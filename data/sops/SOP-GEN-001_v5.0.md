---
sopCode: SOP-GEN-001
title: Lockout/Tagout (LOTO) for Machine Maintenance
version: "5.0"
status: APPROVED
effectiveDate: 2026-01-15
equipmentTypes: [CNC_MILLING, CNC_TURNING, HYDRAULIC_PRESS, CONVEYOR, WELDING_ROBOT, AIR_COMPRESSOR, PACKAGING_ROBOT, INSPECTION_STATION, MATERIAL_HANDLING]
faultCategories: [VIBRATION, OVERHEATING, NOISE, PRESSURE, STOPPAGE, LEAK, ELECTRICAL, QUALITY_DEFECT, OTHER]
---
<!-- page: 1 -->
# SOP-GEN-001 Lockout/Tagout (LOTO) for Machine Maintenance — v5.0

*Sample procedure authored for the FactoryVerse prototype. Not a manufacturer procedure.*

## 1. Scope

This procedure applies to every inspection, repair, part replacement, calibration, lubrication or cleaning task on plant equipment where unexpected energisation, start-up or release of stored energy could injure a person. It applies to employees and contractors. Every equipment-specific SOP in the FactoryVerse library references this procedure for isolation.

## 2. Safety and Responsibilities

- Only authorised persons who have completed LOTO training may apply locks.
- Each person working on the equipment applies their own personal lock and tag. Group lockout uses a lock box; every worker adds a personal lock to the box.
- Never remove another person's lock. Never bypass, defeat or jumper interlocks, light curtains or guards to perform maintenance.
- The supervisor must be informed before isolation of any production asset.

<!-- page: 2 -->
## 3. Required Tools and Materials

- Personal safety padlock (red, keyed individually) and danger tag with name, date and reason.
- Multi-lock hasp and group lock box for team work.
- Voltage tester rated for the circuit (verified on a known live source before and after use).
- Bleed-down tools for hydraulic and pneumatic circuits; blocks or pins for gravity loads (press rams, lift masts).

## 4. Isolation Steps

1. Prepare: identify every energy source from the asset isolation chart — electrical, hydraulic, pneumatic, stored mechanical (springs, flywheels, raised loads), thermal and chemical.
2. Notify affected operators that the machine will be shut down and locked out.
3. Shut down the machine using the normal stop sequence at the HMI.
4. Isolate: open the main disconnect, close air and hydraulic isolation valves.
5. Apply personal locks and tags to every isolation point.
6. Release stored energy: bleed hydraulic accumulators to zero, vent pneumatic receivers, block raised rams or masts, allow hot surfaces to cool below 45 °C.
7. Verify zero energy: attempt a start from the HMI (with everyone clear), test for absence of voltage, read pressure gauges at zero.

<!-- page: 3 -->
## 5. Acceptance Criteria

- All energy sources on the isolation chart are isolated, locked, tagged and verified at zero energy.
- Lock and tag details are recorded on the work order.
- Restoration: tools removed, guards refitted and functional, personnel clear, locks removed only by their owners, supervisor informed before restart.

## 6. Escalation

- If an energy source cannot be isolated or verified at zero, stop and escalate to the shift supervisor. Do not proceed.
- If a lock owner is unavailable, only the maintenance manager may authorise lock removal following the documented absent-owner procedure.
- Report any near miss through the plant incident system the same shift.
