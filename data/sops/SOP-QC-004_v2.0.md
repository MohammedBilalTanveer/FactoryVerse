---
sopCode: SOP-QC-004
title: CMM Probe Calibration and Air Bearing Check
version: "2.0"
status: APPROVED
effectiveDate: 2026-04-01
equipmentTypes: [INSPECTION_STATION]
faultCategories: [QUALITY_DEFECT, PRESSURE]
---
<!-- page: 1 -->
# SOP-QC-004 CMM Probe Calibration and Air Bearing Check — v2.0

*Sample procedure authored for the FactoryVerse prototype. Not a manufacturer procedure.*

## 1. Scope

Probe qualification, stylus replacement and air bearing supply checks on the bridge coordinate measuring machine (Quality Inspection Station, QC-I01) when measurement uncertainty, probe drift or air bearing pressure alarms occur.

## 2. Safety and Lockout/Tagout

- Put the CMM in emergency stop and lock out the controller per SOP-GEN-001 before working within the bridge travel.
- Never bypass the bridge collision guards or the emergency stop.
- Handle the granite table and reference sphere with clean gloves.

## 3. Required Tools and Parts

- Certified reference sphere; probe qualification program.
- Probe stylus SP-QC-STY-020; air filter element for the CMM supply.

<!-- page: 2 -->
## 4. Diagnostic Steps

1. Check air bearing pressure on telemetry: below 4.0 bar is a warning. Drain the water trap and replace a blocked inlet filter.
2. Check probe temperature drift; allow 2 hours of thermal stabilisation after the lab door has been left open.
3. Run probe qualification on the reference sphere. Deviation above 3 µm indicates stylus damage or a loose stylus.
4. Lock out, then inspect and replace the stylus with SP-QC-STY-020; re-qualify.
5. Re-measure the daily check artefact.

## 5. Acceptance Criteria

- Qualification deviation below 1.5 µm; measurement uncertainty below 3.0 µm.
- Air bearing pressure between 4.5 and 6.0 bar.

<!-- page: 3 -->
## 6. Escalation

- Out-of-tolerance results after re-qualification: quarantine parts measured since the last good check and inform the quality supervisor.
