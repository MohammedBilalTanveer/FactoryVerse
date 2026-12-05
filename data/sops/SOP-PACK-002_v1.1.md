---
sopCode: SOP-PACK-002
title: Palletising Robot Vacuum Gripper Fault
version: "1.1"
status: APPROVED
effectiveDate: 2025-08-12
equipmentTypes: [PACKAGING_ROBOT]
faultCategories: [STOPPAGE, OTHER]
---
<!-- page: 1 -->
# SOP-PACK-002 Palletising Robot Vacuum Gripper Fault — v1.1

*Sample procedure authored for the FactoryVerse prototype. Not a manufacturer procedure.*

## 1. Scope

Recovery from "vacuum not reached" stoppages, dropped cartons and low cycle rate on the palletising robot with vacuum gripper (Automated Packaging Robot, PACK-R01).

## 2. Safety and Lockout/Tagout

- Stop the robot, open the cell gate with the interlock active and lock out per SOP-GEN-001 before entering the cell.
- Never bypass the gate interlock, light curtains or muting sensors.
- Do not stand under a raised gripper; lower it to the rest position before work.

## 3. Required Tools and Parts

- Vacuum gauge; soapy water spray for leak detection.
- Vacuum cup set SP-PACK-VAC-080.

<!-- page: 2 -->
## 4. Diagnostic Steps

1. Read the gripper vacuum level on telemetry. Below 70 % is a warning; below 55 % cartons may drop.
2. Lock out, then inspect the vacuum cups for tears, hardening and flattened bellows; replace the set with SP-PACK-VAC-080.
3. Check vacuum hoses and fittings for leaks; clean the vacuum generator silencer and filter.
4. Check carton quality (open flaps, wet board) at the infeed conveyor.

## 5. Acceptance Criteria

- Vacuum level at least 85 % on a test carton; no carton drops over 50 cycles.
- Cycle rate at least 30 picks/min.

<!-- page: 3 -->
## 6. Escalation

- Repeated dropped loads: stop the cell and inform the supervisor before restart.
