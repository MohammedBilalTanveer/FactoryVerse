"""UNIT: pure functions (no database)."""
from __future__ import annotations

import pytest

from app.core.security import hash_password, verify_password
from app.services.assets import compact, normalize
from app.services.confirmation_validator import classify
from app.services.fault_reports import infer_category
from app.services.rules import PolicyInput, evaluate
from app.services.telemetry import metric_status


@pytest.mark.parametrize("text", ["yes", "Yes, submit it", "confirm", "go ahead", "haan", "haanji", "haan ji, submit kar do",
                                  "theek hai", "houdu", "sari", "submit maadi", "okay proceed", "ok"])
def test_affirmative(text):
    assert classify(text) == "AFFIRMATIVE"


@pytest.mark.parametrize("text", ["no", "No.", "cancel", "illa", "beda", "nahi", "mat karo", "don't submit",
                                  "do not confirm", "submit beda", "nope"])
def test_negative(text):
    assert classify(text) == "NEGATIVE"


@pytest.mark.parametrize("text", ["maybe later?", "yes?", "should I?", "I think so", "wait, I meant the hydraulic press",
                                  "yes but change the part", "pata nahi", "", None, "purple", "yes no", "hmm ok"])
def test_ambiguous(text):
    assert classify(text) == "AMBIGUOUS"


def test_normalisation():
    assert normalize("CNC-A01") == "cnc a01"
    assert normalize("CNC A zero one") == "cnc a 01"
    assert compact("cnc a 1") == compact("CNC-A01")


def test_password_hashing():
    h = hash_password("s3cret", iterations=1000)
    assert h.startswith("pbkdf2_sha256$1000$") and verify_password("s3cret", h) and not verify_password("x", h)


def test_metric_status():
    assert metric_status(6.2, "HIGH", 4.5, 7.1) == "WARNING"
    assert metric_status(7.2, "HIGH", 4.5, 7.1) == "CRITICAL"
    assert metric_status(0.5, "LOW", 0.8, 0.3) == "WARNING"
    assert metric_status(5, "NONE", None, None) == "NORMAL"


def test_policy():
    warn = [{"label": "Spindle vibration", "value": 6.2, "unit": "mm/s", "status": "WARNING"}]
    r = evaluate(PolicyInput("VIBRATION", "INSPECTION", warn, False))
    assert r.priority == "HIGH" and r.requires_approval
    r = evaluate(PolicyInput("QUALITY_DEFECT", "CALIBRATION", [], False))
    assert r.priority == "MEDIUM" and not r.requires_approval
    r = evaluate(PolicyInput("NOISE", "INSPECTION", [], True))
    assert r.priority == "HIGH"
    r = evaluate(PolicyInput("OTHER", "CLEANING", [{"label": "x", "value": 1, "unit": "", "status": "CRITICAL"}], True))
    assert r.priority == "CRITICAL"
    r = evaluate(PolicyInput("OTHER", "REPAIR", [], False, parts_cost=30000))
    assert r.requires_approval and any("exceeds" in x for x in r.approval_reasons)


def test_infer_category():
    assert infer_category("spindle vibration jaasti ide") == "VIBRATION"
    assert infer_category("oil leaking under the press") == "LEAK"
    assert infer_category("strange smell") == "OTHER"
