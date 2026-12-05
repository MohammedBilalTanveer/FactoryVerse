---
sopCode: SOP-HYD-003
title: Hydraulic Press Noise, Leak and Pressure Diagnosis
version: "2.1"
status: APPROVED
effectiveDate: 2026-02-10
equipmentTypes: [HYDRAULIC_PRESS]
faultCategories: [NOISE, PRESSURE, LEAK, VIBRATION]
---
<!-- page: 1 -->
# SOP-HYD-003 Hydraulic Press Noise, Leak and Pressure Diagnosis — v2.1

*Sample procedure authored for the FactoryVerse prototype. Not a manufacturer procedure.*

## 1. Scope

Diagnosis of abnormal pump noise, knocking, pump vibration, oil leaks and pressure deviation on H-frame hydraulic presses (for example the Hydraulic Press Station, HYD-P01) and their power packs.

## 2. Safety and Lockout/Tagout

- Lock out the press per SOP-GEN-001. Lower the ram onto blocks or insert the ram safety pin before any work under the ram.
- Bleed the accumulator and verify 0 bar on the system gauge before loosening any fitting. Hydraulic oil under pressure can penetrate skin — never search for leaks with your hands; use cardboard.
- Never bypass the light curtain or two-hand control.
- Allow oil to cool below 45 °C before opening the tank.

## 3. Required Tools and Parts

- Calibrated pressure gauge 0–400 bar with test point adapter; infrared thermometer; vibration meter.
- Coupling alignment tool (dial or laser).
- Seal kit SP-HYD-SEAL-200, pressure relief valve cartridge SP-HYD-PRV-250, pump-motor coupling spider SP-HYD-CPL-090.

<!-- page: 2 -->
## 4. Diagnostic Steps — Pump Noise and Vibration

1. With guards closed, listen at the power pack during the pressing cycle. Whining suggests cavitation (low oil level, clogged suction strainer); knocking at start of stroke suggests coupling wear or air in the oil.
2. Measure pump vibration at the pump bearing housing. Above 4.5 mm/s is a warning. A rising trend after a coupling repair suggests misalignment.
3. Lock out, then inspect the pump-motor coupling spider for cracking or missing teeth; replace with SP-HYD-CPL-090 and re-align to within 0.05 mm.
4. Check oil level and condition; milky oil indicates water ingress.

## 5. Diagnostic Steps — Pressure and Leaks

1. Connect the test gauge and compare system pressure with the set-point (220 bar nominal). Pressure hunting or failure to reach set-point suggests a worn relief valve; replace cartridge SP-HYD-PRV-250 and reset per the setting card.
2. Inspect the main cylinder rod for oil film and the drip tray level. Weeping at the rod indicates seal wear; replace with seal kit SP-HYD-SEAL-200.
3. Inspect hoses and fittings for wetness; tighten or replace only after pressure is released.

<!-- page: 3 -->
## 6. Acceptance Criteria

- System pressure within ±5 bar of set-point with no hunting over 20 strokes.
- Pump vibration below 2.8 mm/s after corrective action; no knocking.
- No visible leakage after 500 test strokes. Oil temperature below 55 °C.

## 7. Escalation

- Pressure above 250 bar or a burst hose: stop, isolate and inform the supervisor immediately.
- Cylinder seal replacement or relief valve replacement requires supervisor approval of the work order.
- Repeated pump vibration within 90 days: escalate to the maintenance engineer for pump inspection.
