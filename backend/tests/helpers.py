from __future__ import annotations


def proposal_body(asset_id: str = "QC-I01", category: str = "QUALITY_DEFECT", action: str = "CALIBRATION",
                  parts: list[tuple[str, int]] | None = None, sop: str = "SOP-QC-004", **extra) -> dict:
    body = {
        "assetId": asset_id,
        "symptom": f"Test symptom on {asset_id}",
        "faultCategory": category,
        "diagnosisNote": "Suspected wear; inspection required.",
        "proposedAction": "Inspect per SOP and correct.",
        "actionType": action,
        "sopReferences": [{"sopCode": sop, "section": "4. Diagnostic Steps"}],
        "requiredParts": [{"partNumber": p, "quantity": q} for p, q in (parts or [])],
    }
    body.update(extra)
    return body


def propose(client, headers, **kw):
    r = client.post("/api/work-orders/proposals", json=proposal_body(**kw), headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


def confirm(client, headers, wo, utterance="yes, submit it", method="VOICE", token=None, asset=None):
    return client.post(f"/api/work-orders/{wo['id']}/confirm", headers=headers, json={
        "confirmationToken": token or wo["confirmationToken"], "expectedAssetId": asset or wo["assetId"],
        "method": method, "utterance": utterance})
