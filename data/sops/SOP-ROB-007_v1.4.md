---
sopCode: SOP-ROB-007
title: Welding Robot Torch Cooling and Joint Overheat Inspection
version: "1.4"
status: APPROVED
effectiveDate: 2026-03-05
equipmentTypes: [WELDING_ROBOT]
faultCategories: [OVERHEATING, QUALITY_DEFECT]
---
<!-- page: 1 -->
# SOP-ROB-007 Welding Robot Torch Cooling and Joint Overheat Inspection — v1.4

*Sample procedure authored for the FactoryVerse prototype. Not a manufacturer procedure.*

## 1. Scope

Inspection of high torch coolant temperature, torch overheating, joint motor over-temperature and weld quality defects (porosity, erratic wire feed) on the robotic MIG welding cell (ROB-W01).

## 2. Safety and Lockout/Tagout

- Enter the fenced cell only after the robot is stopped, the cell door is open with the safety interlock active, and the cell is locked out per SOP-GEN-001.
- Never bypass the cell door interlock, light curtain or teach-pendant enabling switch.
- The torch, contact tip and coolant lines can exceed 60 °C; allow to cool and wear heat-resistant gloves.
- Ensure fume extraction is running when the cell is restarted for test welds.

## 3. Required Tools and Parts

- Infrared thermometer; flow measuring cup and stopwatch; liner cutting gauge.
- Torch liner SP-ROB-LNR-350 (approved alternative SP-ROB-LNR-350A), coolant hose SP-ROB-HSE-010, torch coolant pump SP-ROB-CPM-024.

<!-- page: 2 -->
## 4. Diagnostic Steps — Torch Cooling

1. Check the torch coolant temperature on the telemetry screen. Above 40 °C is a warning; above 50 °C stop welding.
2. Lock out. Check coolant level in the recirculator and the return flow: at least 1.0 l/min at the return line.
3. Inspect coolant hoses for kinks, crushing or leaks; replace with SP-ROB-HSE-010.
4. If flow is low with clean hoses and a full tank, the coolant pump is suspected; replacement of SP-ROB-CPM-024 requires supervisor approval.
5. Clean the recirculator radiator fins.

## 5. Diagnostic Steps — Weld Quality and Wire Feed

1. Inspect welds for porosity and irregular bead width.
2. Lock out, remove the torch liner and check for kinks and swarf. Replace with SP-ROB-LNR-350 or the approved alternative SP-ROB-LNR-350A, cut to gauge.
3. Replace the contact tip and clean the gas nozzle; check shielding gas flow (12–15 l/min).
4. Check joint motor temperatures on the robot controller; if above 65 °C, check axis loading and the cabinet cooling fan.

<!-- page: 3 -->
## 6. Acceptance Criteria

- Torch coolant temperature below 35 °C after 30 minutes of production welding.
- Return coolant flow at least 1.0 l/min, no leaks.
- Test welds free from visible porosity; wire feed stable.

## 7. Escalation

- Coolant temperature above 50 °C or a coolant leak inside the cell: stop the robot and inform the supervisor.
- Pump replacement requires supervisor approval; if the part is out of stock, the supervisor decides on a temporary production plan.
