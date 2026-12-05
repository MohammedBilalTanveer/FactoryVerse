"""Tiny in-process metrics registry (counters + latency summaries). No external service, no user data.

Usage from any module:  `from app.core.metrics import metrics;  metrics.inc("gemini_errors_total", reason="timeout")`
Label values are truncated and the number of distinct label sets per metric is capped, so a bug or an
attacker cannot grow memory without bound. Never pass user text, ids of people, tokens or file contents
as label values.
"""
from __future__ import annotations

import threading
import time
from collections import defaultdict

MAX_SERIES_PER_METRIC = 200
MAX_LABEL_LEN = 64
_OVERFLOW = (("_overflow", "true"),)


def _key(labels: dict[str, object]) -> tuple[tuple[str, str], ...]:
    return tuple(sorted((str(k), str(v)[:MAX_LABEL_LEN]) for k, v in labels.items()))


class _Summary:
    __slots__ = ("count", "total", "max", "buckets")
    BOUNDS = (0.005, 0.025, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0)

    def __init__(self) -> None:
        self.count = 0
        self.total = 0.0
        self.max = 0.0
        self.buckets = [0] * (len(self.BOUNDS) + 1)

    def add(self, v: float) -> None:
        self.count += 1
        self.total += v
        self.max = max(self.max, v)
        for i, b in enumerate(self.BOUNDS):
            if v <= b:
                self.buckets[i] += 1
                return
        self.buckets[-1] += 1


class Metrics:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._counters: dict[str, dict[tuple, float]] = defaultdict(dict)
        self._summaries: dict[str, dict[tuple, _Summary]] = defaultdict(dict)
        self.started_at = time.time()

    def inc(self, name: str, value: float = 1, **labels: object) -> None:
        k = _key(labels)
        with self._lock:
            series = self._counters[name]
            if k not in series and len(series) >= MAX_SERIES_PER_METRIC:
                k = _OVERFLOW
            series[k] = series.get(k, 0) + value

    def observe(self, name: str, seconds: float, **labels: object) -> None:
        k = _key(labels)
        with self._lock:
            series = self._summaries[name]
            if k not in series and len(series) >= MAX_SERIES_PER_METRIC:
                k = _OVERFLOW
            series.setdefault(k, _Summary()).add(seconds)

    def counter(self, name: str, **labels: object) -> float:
        with self._lock:
            return self._counters.get(name, {}).get(_key(labels), 0)

    def total(self, name: str) -> float:
        with self._lock:
            return sum(self._counters.get(name, {}).values())

    def snapshot(self) -> dict:
        with self._lock:
            return {
                "uptimeSeconds": round(time.time() - self.started_at, 1),
                "counters": {n: [{"labels": dict(k), "value": v} for k, v in s.items()]
                             for n, s in sorted(self._counters.items())},
                "latency": {n: [{"labels": dict(k), "count": m.count, "avgSeconds": round(m.total / m.count, 4),
                                 "maxSeconds": round(m.max, 4),
                                 "buckets": dict(zip([*map(str, _Summary.BOUNDS), "+Inf"], m.buckets))}
                                for k, m in s.items()] for n, s in sorted(self._summaries.items())},
            }

    def prometheus(self) -> str:
        lines: list[str] = []
        snap = self.snapshot()
        for n, series in snap["counters"].items():
            lines.append(f"# TYPE fv_{n} counter")
            for s in series:
                lab = ",".join(f'{k}="{v}"' for k, v in s["labels"].items())
                lines.append(f"fv_{n}{{{lab}}} {s['value']}")
        for n, series in snap["latency"].items():
            lines.append(f"# TYPE fv_{n}_seconds summary")
            for s in series:
                lab = ",".join(f'{k}="{v}"' for k, v in s["labels"].items())
                lines.append(f"fv_{n}_seconds_count{{{lab}}} {s['count']}")
                lines.append(f"fv_{n}_seconds_sum{{{lab}}} {s['avgSeconds'] * s['count']:.6f}")
        return "\n".join(lines) + "\n"

    def reset(self) -> None:
        with self._lock:
            self._counters.clear()
            self._summaries.clear()


metrics = Metrics()
