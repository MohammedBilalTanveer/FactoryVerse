---
sopCode: SOP-UTIL-011
title: Compressor Pressure Fluctuation Troubleshooting
version: "1.3"
status: APPROVED
effectiveDate: 2025-09-01
equipmentTypes: [AIR_COMPRESSOR]
faultCategories: [PRESSURE, OVERHEATING]
---
<!-- page: 1 -->
# SOP-UTIL-011 Compressor Pressure Fluctuation Troubleshooting — v1.3

*Sample procedure authored for the FactoryVerse prototype. Not a manufacturer procedure.*

## 1. Scope

Troubleshooting of discharge pressure fluctuation (hunting), failure to reach set pressure and high discharge temperature on rotary screw air compressors such as the Air Compressor Unit (UTIL-C01).

## 2. Safety and Lockout/Tagout

- Lock out the compressor electrically per SOP-GEN-001, close the discharge isolation valve and vent the separator tank to 0 bar before opening any component.
- Compressed air can cause serious injury; never point air at people. Hot oil and surfaces above 80 °C.
- Never bypass the safety valve or pressure switch interlocks.

## 3. Required Tools and Parts

- Calibrated test gauge 0–16 bar; infrared thermometer.
- Inlet (unloader) valve kit SP-UTIL-IVK-037; pressure switch SP-UTIL-PSW-010.

<!-- page: 2 -->
## 4. Diagnostic Steps

1. Read the pressure fluctuation (peak-to-peak) and discharge pressure on telemetry. More than 0.4 bar peak-to-peak is a warning.
2. Compare demand: check for new large air users or leaks in the distribution line (listen at the receiver and drops).
3. Verify the load/unload band at the controller and the pressure switch calibration with the test gauge; replace a drifting switch with SP-UTIL-PSW-010.
4. Lock out and vent, then inspect the inlet (unloader) valve for sticking or worn seals; service with kit SP-UTIL-IVK-037.
5. Check the receiver auto-drain and the dryer pressure drop.
6. High discharge temperature: clean the oil cooler and check oil level and fan.

## 5. Acceptance Criteria

- Pressure fluctuation below 0.25 bar peak-to-peak over 30 minutes.
- Discharge pressure within the load/unload band (7.0–7.8 bar).
- Discharge temperature below 95 °C.

<!-- page: 3 -->
## 6. Escalation

- Pressure above 9.2 bar or safety valve lifting: stop the compressor and inform the supervisor.
- Plant-wide air pressure loss affecting production: inform the shift supervisor immediately.
