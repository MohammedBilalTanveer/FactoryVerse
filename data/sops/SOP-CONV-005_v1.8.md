---
sopCode: SOP-CONV-005
title: Conveyor Stoppage and Belt Tracking
version: "1.8"
status: APPROVED
effectiveDate: 2025-11-20
equipmentTypes: [CONVEYOR]
faultCategories: [STOPPAGE, NOISE, ELECTRICAL]
---
<!-- page: 1 -->
# SOP-CONV-005 Conveyor Stoppage and Belt Tracking — v1.8

*Sample procedure authored for the FactoryVerse prototype. Not a manufacturer procedure.*

## 1. Scope

Recovery from unplanned conveyor stoppage, overload trips, belt drift (mistracking), squealing or rumbling noise and drive electrical faults on powered belt conveyors such as the Main Conveyor Line (CONV-P01).

## 2. Safety and Lockout/Tagout

- Lock out the conveyor drive and any upstream/downstream feeders per SOP-GEN-001 before clearing a jam or touching the belt. A stopped conveyor can restart automatically.
- Never reach into nip points or pull a jammed product while the belt is energised.
- Never remove or bypass guards or pull-cord emergency stops. Refit all guards before restart.

## 3. Required Tools and Parts

- Clamp meter for drive motor current; belt tension gauge; straight edge.
- Conveyor drive belt SP-CONV-BLT-1200; tracking idler roller SP-CONV-IDL-060.

<!-- page: 2 -->
## 4. Diagnostic Steps

1. Read the drive fault code on the HMI. Overload trips with motor current above 18 A suggest a jam, seized roller or over-tensioned belt.
2. Lock out, then walk the full length and clear debris from return rollers and the tail pulley.
3. Check belt tracking: the belt edge must run within 10 mm of centre. Adjust the tracking idler in small steps; replace a seized idler with SP-CONV-IDL-060.
4. Inspect the belt for edge fraying, cracks or glazing. Replace the belt with SP-CONV-BLT-1200 if damaged, and set tension to the value on the drive label.
5. Check the drive gearbox oil level and listen for bearing rumble after restart.
6. Electrical: verify the motor overload setting and terminal tightness (by an authorised electrician only).

## 5. Acceptance Criteria

- Belt speed at least 1.0 m/s, belt centred within 10 mm over three full revolutions.
- Drive motor current below 15 A at nominal load; drive temperature below 60 °C.
- No squeal or rumble; all guards fitted and emergency pull-cords tested.

<!-- page: 3 -->
## 6. Escalation

- Repeated trips within one shift or burnt insulation smell: isolate and call the electrician and supervisor.
- Belt replacement requires supervisor approval of the work order.
