---
sopCode: SOP-CNC-014
title: CNC Spindle Vibration Inspection
version: "3.2"
status: APPROVED
effectiveDate: 2026-06-01
equipmentTypes: [CNC_MILLING, CNC_TURNING]
faultCategories: [VIBRATION, NOISE]
---
<!-- page: 1 -->
# SOP-CNC-014 CNC Spindle Vibration Inspection — v3.2

*Sample procedure authored for the FactoryVerse prototype. Not a manufacturer procedure.*

## 1. Scope

Inspection of high spindle vibration, chatter or abnormal spindle noise on CNC milling centres (for example CNC Milling Centre A, CNC-A01) and CNC turning centres (CNC Turning Centre B, CNC-B02). Applies when spindle vibration exceeds the warning threshold of 4.5 mm/s RMS, when vibration is rising steadily over a shift, or when operators report chatter marks, humming or grinding from the spindle. Version 3.2 replaces v2.0 and adds the spindle bearing inspection in section 5.

## 2. Safety and Lockout/Tagout

- Isolate the machine following SOP-GEN-001 (Lockout/Tagout) before opening the enclosure or touching the spindle. Running measurements in section 4 are taken with the enclosure doors closed and interlocks active.
- Never bypass the door interlock or guards to observe a running spindle.
- Allow the spindle to cool below 45 °C before handling the spindle nose or tool holder.
- Wear cut-resistant gloves when handling tools and safety glasses at all times.

## 3. Required Tools and Parts

- Portable vibration meter with magnetic accelerometer (velocity mm/s RMS, 10 Hz–1 kHz).
- Dial test indicator 0.001 mm with magnetic base; test bar for spindle runout.
- Torque wrench for drawbar and tool holder checks.
- Spindle bearing lubricant cartridge SP-CNC-LUB-220.
- Spindle bearing set SP-CNC-BRG-7014 (only if section 5 indicates bearing damage; replacement requires supervisor approval).

<!-- page: 2 -->
## 4. Vibration Measurement

1. With the enclosure closed, run the spindle warm-up program at 2 000, 6 000 and 8 000 rpm for 3 minutes each.
2. Measure spindle vibration at the spindle housing (front, radial) using the magnetic accelerometer mount point. Record mm/s RMS at each speed.
3. Compare with the trend on the asset telemetry screen. A steady rise over 24 hours (for example 2 mm/s rising towards 6 mm/s) points to progressive bearing wear or lubrication starvation rather than a tooling problem.
4. Repeat with a balanced test tool holder. If vibration drops sharply, the cause is tool or holder imbalance — replace or rebalance the tooling and close the inspection.

## 5. Spindle Bearing Inspection

Perform this section when spindle vibration stays above 4.5 mm/s with the balanced test holder, or when high vibration repeats within 90 days of a previous spindle vibration repair.

1. Lock out the machine per SOP-GEN-001 and verify zero energy.
2. Check spindle runout with the test bar and dial indicator: radial runout at the spindle nose must not exceed 0.003 mm, and at 300 mm not more than 0.010 mm.
3. Rotate the spindle slowly by hand and feel for roughness, notchiness or tight spots, which suggest bearing raceway damage.
4. Inspect the spindle lubrication unit: cartridge level, delivery line and metering valve. Replace an empty cartridge with SP-CNC-LUB-220 and run the lubrication cycle three times.
5. Check spindle bearing temperature rise during the warm-up program; a rise of more than 20 °C above ambient together with high vibration suggests the suspected bearing damage is progressing.
6. If runout or roughness is out of limit, the spindle bearing set SP-CNC-BRG-7014 must be replaced by a qualified spindle technician. Record the finding as "suspected bearing wear" until the bearings are inspected on the bench.

<!-- page: 3 -->
## 6. Acceptance Criteria

- Spindle vibration below 2.8 mm/s RMS at all test speeds after the corrective action.
- Radial runout within the limits in section 5.
- Spindle temperature stable below 65 °C after a 30 minute run.
- Test cut on scrap material shows no chatter marks.
- Work order records the readings before and after, parts used and the technician name.

## 7. Escalation

- Vibration above 7.1 mm/s (critical): stop the machine and inform the shift supervisor; do not resume production.
- Bearing replacement, or any repeat of high spindle vibration within 90 days, requires supervisor approval of the work order.
- If the cause cannot be found within 2 hours, escalate to the maintenance engineer for spectrum analysis.
