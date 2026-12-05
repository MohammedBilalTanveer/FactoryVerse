"""Priority and supervisor-approval policy evaluated from data/seed/approval_rules.json.

The rule file uses a small, fixed condition vocabulary; each supported condition is implemented below.
Unknown conditions raise at evaluation time rather than being silently ignored.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from app.core.enums import PRIORITIES
from app.services.seed_data import approval_rules

PRIORITY_ORDER = {p: i for i, p in enumerate(PRIORITIES)}


@dataclass
class PolicyInput:
    fault_category: str
    action_type: str
    metrics: list[dict]                   # latest TelemetryMetric dicts
    repeat_incident: bool
    repeat_detail: str | None = None
    parts_cost: float = 0.0


@dataclass
class PolicyResult:
    priority: str
    priority_reasons: list[str] = field(default_factory=list)
    requires_approval: bool = False
    approval_reasons: list[str] = field(default_factory=list)


def _list_in(cond: str) -> list[str]:
    m = re.search(r"\[(.*?)\]", cond)
    return [x.strip() for x in m.group(1).split(",")] if m else []


def _flagged(metrics: list[dict], status: str) -> list[str]:
    return [f"{m['label']} {m['value']} {m['unit']} ({status})" for m in metrics if m["status"] == status]


def evaluate(inp: PolicyInput, rules: dict | None = None) -> PolicyResult:
    rules = rules or approval_rules()
    priority = None
    reasons: list[str] = []
    for rule in rules["priorityRules"]:
        cond = rule["if"].strip()
        if "raiseBy" in rule:
            continue  # modifiers applied after the base priority
        hit = False
        why = ""
        if cond == "anyMetricStatus == CRITICAL":
            crit = _flagged(inp.metrics, "CRITICAL")
            hit, why = bool(crit), f"Simulated telemetry CRITICAL: {', '.join(crit)}"
        elif cond.startswith("anyMetricStatus == WARNING and faultCategory in"):
            warn = _flagged(inp.metrics, "WARNING")
            cats = _list_in(cond)
            hit = bool(warn) and inp.fault_category in cats
            why = f"Simulated telemetry WARNING ({', '.join(warn)}) with {inp.fault_category} fault"
        elif cond.startswith("faultCategory in"):
            hit = inp.fault_category in _list_in(cond)
            why = f"Fault category {inp.fault_category} is high-impact"
        elif cond == "default":
            hit, why = True, "Default priority"
        else:
            raise ValueError(f"Unsupported priority rule condition: {cond}")
        if hit:
            priority = rule["priority"]
            reasons.append(why)
            break
    priority = priority or "MEDIUM"
    for rule in rules["priorityRules"]:
        if "raiseBy" not in rule:
            continue
        m = re.match(r"repeatIncidentWithinDays\((\d+)\)", rule["if"].strip())
        if not m:
            raise ValueError(f"Unsupported priority modifier: {rule['if']}")
        if inp.repeat_incident:
            cap = PRIORITY_ORDER[rule.get("max", "CRITICAL")]
            cur = PRIORITY_ORDER[priority]
            new = min(cur + int(rule["raiseBy"]), max(cap, cur))
            detail = f" ({inp.repeat_detail})" if inp.repeat_detail else ""
            if new != cur:
                priority = PRIORITIES[new]
                reasons.append(f"Repeat incident within {m.group(1)} days{detail}: priority raised to {priority}")
            else:
                reasons.append(f"Repeat incident within {m.group(1)} days{detail}")

    approval: list[str] = []
    if priority in rules.get("requireApprovalPriorities", []):
        approval.append(f"Priority {priority} requires supervisor approval")
    if inp.action_type in rules.get("requireApprovalActionTypes", []):
        approval.append(f"Action type {inp.action_type} requires supervisor approval")
    limit = rules.get("requireApprovalWhenPartsCostAbove")
    if limit is not None and inp.parts_cost > float(limit):
        approval.append(f"Parts cost {rules.get('currency', 'INR')} {inp.parts_cost:,.0f} exceeds "
                        f"{rules.get('currency', 'INR')} {float(limit):,.0f}")
    return PolicyResult(priority=priority, priority_reasons=reasons, requires_approval=bool(approval),
                        approval_reasons=approval)
