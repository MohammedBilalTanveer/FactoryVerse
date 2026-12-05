"""Deterministic telemetry simulator + asset status derivation.

All values are SIMULATED. The demo scenario (asset_registry.json → demoScenario) defines start→target
ramps over the 24 h history; every other metric uses a fixed NORMAL baseline below its warn threshold.
Noise is derived from `random.Random(f"{seed}:{assetId}:{metricKey}:{index}")`, so a given index always
yields the same value (history is reproducible after every demo reset).
"""
from __future__ import annotations

import asyncio
import logging
import random
import threading
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select, text
from sqlalchemy.orm import Session

from app.core.timeutil import iso_z, utcnow
from app.models import Asset, AssetTelemetry, TelemetryDefinition, WorkOrder
from app.services import events
from app.services.seed_data import asset_registry

log = logging.getLogger("factoryverse.telemetry")

HISTORY_HOURS = 24
STEP_MINUTES = 15
HISTORY_STEPS = HISTORY_HOURS * 60 // STEP_MINUTES  # 96 intervals → 97 points
PRUNE_HOURS = 48
BASELINE_NOISE_PCT = 2.0

# Illustrative NORMAL baselines (below warn thresholds). Counters grow with time.
BASELINES: dict[str, dict[str, float]] = {
    "CNC_MILLING": {"spindle_vibration": 1.8, "spindle_temperature": 46, "spindle_load": 52, "spindle_speed": 8000,
                    "operating_hours": 12480},
    "CNC_TURNING": {"chuck_vibration": 1.9, "spindle_temperature": 44, "coolant_temperature": 24, "spindle_load": 48,
                    "operating_hours": 9870},
    "HYDRAULIC_PRESS": {"hydraulic_pressure": 212, "oil_temperature": 46, "pump_vibration": 2.4, "stroke_count": 380},
    "CONVEYOR": {"belt_speed": 1.2, "motor_current": 12.5, "drive_temperature": 41},
    "WELDING_ROBOT": {"torch_coolant_temperature": 30, "joint_motor_temperature": 48, "arc_current": 245,
                      "wire_feed_rate": 9.5},
    "AIR_COMPRESSOR": {"discharge_pressure": 7.4, "pressure_fluctuation": 0.15, "discharge_temperature": 82,
                       "motor_current": 58},
    "PACKAGING_ROBOT": {"cycle_rate": 36, "vacuum_level": 91, "joint_temperature": 44},
    "INSPECTION_STATION": {"probe_temperature_drift": 0.25, "air_bearing_pressure": 5.2, "measurement_uncertainty": 1.6},
    "MATERIAL_HANDLING": {"battery_soc": 88, "hydraulic_pressure": 150, "drive_motor_temperature": 46},
}
# counters: value = base + rate_per_hour * hours_since_history_start (no noise)
COUNTERS: dict[str, float] = {"operating_hours": 1.0, "stroke_count": 48.0}

STATUS_RANK = {"NORMAL": 0, "WARNING": 1, "CRITICAL": 2}

# One lock serialises simulator ticks and demo resets.
telemetry_lock = threading.RLock()


# ───────────── definitions ─────────────
_defs_cache: dict[str, list[dict[str, Any]]] | None = None


def load_definitions(db: Session, refresh: bool = False) -> dict[str, list[dict[str, Any]]]:
    global _defs_cache
    if _defs_cache is None or refresh:
        rows = db.execute(select(TelemetryDefinition).order_by(TelemetryDefinition.equipment_type,
                                                               TelemetryDefinition.sort_order)).scalars().all()
        out: dict[str, list[dict[str, Any]]] = {}
        for r in rows:
            out.setdefault(r.equipment_type, []).append({
                "metricKey": r.metric_key, "label": r.label, "unit": r.unit, "direction": r.direction,
                "warn": r.warn, "crit": r.crit, "sortOrder": r.sort_order,
            })
        # catalogue types that borrow another type's telemetry profile
        from app.models import EquipmentType

        for code, profile in db.execute(select(EquipmentType.code, EquipmentType.telemetry_profile)).all():
            if code not in out and profile in out:
                out[code] = out[profile]
        _defs_cache = out
    return _defs_cache


def metric_status(value: float, direction: str, warn: float | None, crit: float | None) -> str:
    if direction == "HIGH":
        if crit is not None and value >= crit:
            return "CRITICAL"
        if warn is not None and value >= warn:
            return "WARNING"
    elif direction == "LOW":
        if crit is not None and value <= crit:
            return "CRITICAL"
        if warn is not None and value <= warn:
            return "WARNING"
    return "NORMAL"


# ───────────── scenario values ─────────────
def scenario() -> dict:
    return asset_registry()["demoScenario"]


def _overrides() -> dict[tuple[str, str], dict]:
    return {(o["assetId"], o["metricKey"]): o for o in scenario()["overrides"]}


def _round(v: float) -> float:
    return round(v, 3) if abs(v) < 10 else round(v, 2) if abs(v) < 1000 else round(v, 1)


def simulated_value(asset_id: str, equipment_type: str, metric_key: str, index: int, hours_since_start: float,
                    *, steady: bool = False) -> float:
    """Value for history index `index` (0..HISTORY_STEPS) or a live tick (steady=True)."""
    seed = scenario()["seed"]
    rng = random.Random(f"{seed}:{asset_id}:{metric_key}:{index}")
    if metric_key in COUNTERS:
        base = BASELINES.get(equipment_type, {}).get(metric_key, 0.0)
        return _round(base + COUNTERS[metric_key] * hours_since_start)
    ov = _overrides().get((asset_id, metric_key))
    if ov:
        f = 1.0 if steady else min(1.0, max(0.0, index / HISTORY_STEPS))
        center = ov["start"] + (ov["target"] - ov["start"]) * f
        pct = float(ov.get("noisePct", 2))
    else:
        center = BASELINES.get(equipment_type, {}).get(metric_key, 1.0)
        pct = 1.0 if metric_key == "spindle_speed" else BASELINE_NOISE_PCT
    return _round(center * (1 + rng.uniform(-pct, pct) / 100.0))


def telemetry_assets(db: Session) -> list[tuple[Asset, str]]:
    """Active assets (incl. ones added by a layout publish) with the telemetry profile of their equipment type
    (equipment_types.telemetry_profile, falling back to the type code). RETIRED assets get no new samples."""
    from app.models import EquipmentType

    profiles = {c: p for c, p in db.execute(select(EquipmentType.code, EquipmentType.telemetry_profile)).all()}
    assets = db.execute(select(Asset).where(Asset.lifecycle_status != "RETIRED").order_by(Asset.asset_id)).scalars()
    return [(a, profiles.get(a.equipment_type) or a.equipment_type) for a in assets]


def generate_history(db: Session, now: datetime | None = None) -> datetime:
    """Replace all telemetry with a fresh deterministic 24 h history ending at `now`. Returns start time."""
    now = (now or utcnow()).replace(second=0, microsecond=0)
    start = now - timedelta(hours=HISTORY_HOURS)
    defs = load_definitions(db)
    scen = scenario()["id"]
    db.execute(delete(AssetTelemetry))
    rows = []
    for asset, profile in telemetry_assets(db):
        for d in defs.get(profile, []):
            for k in range(HISTORY_STEPS + 1):
                t = start + timedelta(minutes=STEP_MINUTES * k)
                v = simulated_value(asset.asset_id, profile, d["metricKey"], k,
                                    (t - start).total_seconds() / 3600)
                rows.append({
                    "asset_id": asset.asset_id, "metric_key": d["metricKey"], "value": v, "unit": d["unit"],
                    "status": metric_status(v, d["direction"], d["warn"], d["crit"]), "recorded_at": t,
                    "source": "SIMULATED", "scenario": scen,
                })
    if rows:
        db.execute(AssetTelemetry.__table__.insert(), rows)
    simulator.history_start = start
    simulator.tick_index = 0
    return start


# ───────────── reads ─────────────
def latest_metrics(db: Session, asset_ids: list[str] | None = None) -> dict[str, list[dict[str, Any]]]:
    """Latest value per metric for each asset → TelemetryMetric dicts (camelCase), ordered per definition."""
    sql = (
        "SELECT DISTINCT ON (asset_id, metric_key) asset_id, metric_key, value, unit, status, recorded_at "
        "FROM asset_telemetry {where} ORDER BY asset_id, metric_key, recorded_at DESC"
    )
    params: dict[str, Any] = {}
    where = ""
    if asset_ids is not None:
        where = "WHERE asset_id = ANY(:ids)"
        params["ids"] = list(asset_ids)
    rows = db.execute(text(sql.format(where=where)), params).mappings().all()
    types = dict(db.execute(select(Asset.asset_id, Asset.equipment_type)).all())
    defs = load_definitions(db)
    out: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        eq = types.get(r["asset_id"])
        d = next((x for x in defs.get(eq, []) if x["metricKey"] == r["metric_key"]), None)
        if d is None:
            continue
        out.setdefault(r["asset_id"], []).append({
            "metricKey": r["metric_key"], "label": d["label"], "value": r["value"], "unit": r["unit"],
            "status": r["status"], "direction": d["direction"], "warn": d["warn"], "crit": d["crit"],
            "recordedAt": iso_z(r["recorded_at"]), "source": "SIMULATED", "_order": d["sortOrder"],
        })
    for lst in out.values():
        lst.sort(key=lambda m: m["_order"])
        for m in lst:
            m.pop("_order", None)
    return out


def series(db: Session, asset: Asset, window_hours: int) -> list[dict[str, Any]]:
    since = utcnow() - timedelta(hours=window_hours, minutes=1)  # include the window-start sample
    rows = db.execute(
        select(AssetTelemetry.metric_key, AssetTelemetry.value, AssetTelemetry.recorded_at)
        .where(AssetTelemetry.asset_id == asset.asset_id, AssetTelemetry.recorded_at >= since)
        .order_by(AssetTelemetry.metric_key, AssetTelemetry.recorded_at)
    ).all()
    by_key: dict[str, list] = {}
    for k, v, t in rows:
        by_key.setdefault(k, []).append({"t": iso_z(t), "v": v})
    out = []
    for d in load_definitions(db).get(asset.equipment_type, []):
        out.append({"metricKey": d["metricKey"], "label": d["label"], "unit": d["unit"],
                    "points": by_key.get(d["metricKey"], [])})
    return out


# ───────────── status derivation ─────────────
def derive_status(db: Session, asset: Asset, metrics: list[dict[str, Any]] | None = None) -> tuple[str, str | None]:
    """API_CONTRACTS §1: UNDER_MAINTENANCE > FAULT (CRITICAL) > WARNING > OPERATIONAL; OFFLINE only via admin/demo."""
    if asset.status == "OFFLINE":
        return "OFFLINE", asset.status_reason
    in_progress = db.execute(
        select(WorkOrder.work_order_number).where(WorkOrder.asset_id == asset.asset_id,
                                                  WorkOrder.status == "IN_PROGRESS").limit(1)
    ).first()
    if in_progress:
        return "UNDER_MAINTENANCE", f"Work order {in_progress[0]} in progress"
    if metrics is None:
        metrics = latest_metrics(db, [asset.asset_id]).get(asset.asset_id, [])
    worst = max((m for m in metrics), key=lambda m: STATUS_RANK[m["status"]], default=None)
    if worst is None or worst["status"] == "NORMAL":
        return "OPERATIONAL", None
    flagged = [m for m in metrics if m["status"] == worst["status"]]
    reason = "; ".join(f"{m['label']} {m['status']} ({m['value']} {m['unit']})" for m in flagged)
    return ("FAULT" if worst["status"] == "CRITICAL" else "WARNING"), f"Simulated telemetry: {reason}"


def refresh_asset_statuses(db: Session, asset_ids: list[str] | None = None, *, emit_events: bool = True) -> list[str]:
    """Recompute status; emits persisted `asset.status_changed` events for changes. Returns changed ids."""
    q = select(Asset).order_by(Asset.asset_id)
    if asset_ids is not None:
        q = q.where(Asset.asset_id.in_(asset_ids))
    assets = db.execute(q.with_for_update()).scalars().all()
    latest = latest_metrics(db, [a.asset_id for a in assets])
    changed = []
    for a in assets:
        status, reason = derive_status(db, a, latest.get(a.asset_id, []))
        if status != a.status:
            prev = a.status
            a.status = status
            a.status_reason = reason
            changed.append(a.asset_id)
            if emit_events:
                events.emit(db, "asset.status_changed", "asset", a.asset_id, a.asset_id,
                            {"assetId": a.asset_id, "previousStatus": prev, "status": status, "reason": reason})
        else:
            a.status_reason = reason
    return changed


# ───────────── simulator ─────────────
class TelemetrySimulator:
    def __init__(self) -> None:
        self.task: asyncio.Task | None = None
        self.history_start: datetime | None = None
        self.tick_index = 0
        self._last_broadcast: dict[str, dict[str, Any]] = {}
        self.interval = 5.0

    @property
    def running(self) -> bool:
        return self.task is not None and not self.task.done()

    def start(self, interval: float) -> None:
        if self.running:
            return
        self.interval = max(0.5, float(interval))
        self.task = asyncio.get_running_loop().create_task(self._run(), name="telemetry-simulator")

    async def stop(self) -> None:
        if self.task:
            self.task.cancel()
            try:
                await self.task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
        self.task = None

    async def _run(self) -> None:
        while True:
            await asyncio.sleep(self.interval)
            try:
                await asyncio.to_thread(self.tick)
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001
                log.exception("telemetry tick failed")

    def reset_state(self) -> None:
        self._last_broadcast.clear()
        self.tick_index = 0

    def tick(self, now: datetime | None = None) -> int:
        """Append one live sample per metric, prune > 48 h, re-derive statuses, broadcast changes."""
        from app.db.session import new_session

        with telemetry_lock:
            db = new_session()
            try:
                now = now or utcnow()
                if self.history_start is None:
                    first = db.execute(select(func.min(AssetTelemetry.recorded_at))).scalar()
                    self.history_start = first or now
                self.tick_index += 1
                idx = HISTORY_STEPS + self.tick_index
                hours = (now - self.history_start).total_seconds() / 3600
                defs = load_definitions(db)
                scen = scenario()["id"]
                rows = []
                for a, profile in telemetry_assets(db):  # re-read every tick: includes newly published assets
                    for d in defs.get(profile, []):
                        v = simulated_value(a.asset_id, profile, d["metricKey"], idx, hours, steady=True)
                        rows.append({"asset_id": a.asset_id, "metric_key": d["metricKey"], "value": v,
                                     "unit": d["unit"], "status": metric_status(v, d["direction"], d["warn"], d["crit"]),
                                     "recorded_at": now, "source": "SIMULATED", "scenario": scen})
                if rows:
                    db.execute(AssetTelemetry.__table__.insert(), rows)
                db.execute(delete(AssetTelemetry).where(AssetTelemetry.recorded_at < now - timedelta(hours=PRUNE_HOURS)))
                refresh_asset_statuses(db)
                db.commit()  # status-change events broadcast in after_commit
                latest = latest_metrics(db)
                statuses = dict(db.execute(select(Asset.asset_id, Asset.status)).all())
                db.commit()
            except Exception:
                db.rollback()
                raise
            finally:
                db.close()
        sent = 0
        for asset_id, metrics in latest.items():
            if self._should_broadcast(asset_id, statuses.get(asset_id), metrics):
                events.broadcast_only("telemetry.updated", "asset", asset_id, asset_id,
                                      {"assetId": asset_id, "status": statuses.get(asset_id), "metrics": metrics})
                sent += 1
        return sent

    def _should_broadcast(self, asset_id: str, status: str | None, metrics: list[dict[str, Any]]) -> bool:
        prev = self._last_broadcast.get(asset_id)
        current = {"status": status, "values": {m["metricKey"]: (m["value"], m["status"]) for m in metrics}}
        if prev is None:
            self._last_broadcast[asset_id] = current
            return True
        if prev["status"] != status:
            self._last_broadcast[asset_id] = current
            return True
        for key, (v, st) in current["values"].items():
            pv = prev["values"].get(key)
            if pv is None or pv[1] != st:
                self._last_broadcast[asset_id] = current
                return True
            base = abs(pv[0]) if pv[0] else 1.0
            if abs(v - pv[0]) / base > 0.01:
                self._last_broadcast[asset_id] = current
                return True
        return False


simulator = TelemetrySimulator()
