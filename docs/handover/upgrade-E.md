# Upgrade handover: Session E (3-D world, spatial state, performance, accessibility)

Branch `upgrade/3d-accessibility`. Worktree `FactoryVerse-upE`. Dev stack used: DB `fv_up_e`, backend 8135, Vite 5185.

## 1. Summary

| Objective | Result |
|---|---|
| Hiding the ground floor hides the legacy shell | Done per building: when every elevation-0 floor of a building is hidden, its roof and upper wall bands are hidden; when every ground floor of the layout is hidden the whole legacy architecture group (walls, merged floor and props, fixtures) is hidden. Layouts without `floors`, or without an elevation-0 floor, are unchanged. Limit: ground-level walls and props of a building are merged with the site into one mesh, so hiding only one of two buildings' ground floors hides that building's roof and upper shell but not its low ground-level walls. |
| Shaft slab openings | Done. Lifts cut their whole footprint in every served floor above. A stair cuts only the part of its run where head room (2.1 m) would reach the slab, ending at the top tread, so the upper landing stays on solid slab. |
| LOD and culling for labels | Done. Off-screen, beyond-range, over-budget (40 / 24 / 12 for high / medium / low) and slab-occluded labels are not shown. Selected, hovered and highlighted labels are pinned. |
| drei `Html` unmount error | Root cause removed: all three `Html` uses are gone. See 3.1. |
| Floor view in the store | Done. `setFloorView`, `focusSpace`, `focusAsset` plus `toggleFloorHidden`, `followFloor`, `announce`, `setSpatialIndex`. |
| Accessible non-3D navigation | Done: "Floors & rooms" tab (floor, room, machine; select, go to room, navigate, hide floor). |
| Keyboard, focus, live regions | Done (4.3). |
| Reduced motion | Machine animation, FAULT ring pulse and the camera tween honour `prefers-reduced-motion`; CSS motion was already reduced globally. |
| Accessibility fixes | Roving tabindex and arrow keys for `Tabs` and `Segmented`; larger hide/show toggle; low-contrast `text-graphite-500` replaced by `-400` in owned folders. |
| Performance benchmark | Harness and fixed scenario built. **A valid fps run was not obtained** (see 5). |

## 2. Files changed and why

New:
- `frontend/src/scene/utils/shafts.ts`: shaft and stair-run geometry, slab openings.
- `frontend/src/scene/utils/labels.ts`: culling, budget and slab occlusion (pure).
- `frontend/src/scene/labels/LabelLayer.tsx`: DOM label layer (`LabelStore`, `Label3D`, `LabelProjector`, `LabelLayerDom`).
- `frontend/src/scene/utils/motion.ts`: live reduced-motion check.
- `frontend/src/scene/dev/bench.ts`: benchmark (`window.__fvBench`).
- `frontend/src/store/spatial.ts`: spatial index and pure floor-follow helpers.
- `frontend/src/features/spatial/SpatialNavigator.tsx`: accessible navigator and live-region announcer.
- Tests: `scene/__tests__/shafts.test.ts`, `store/__tests__/spatialStore.test.ts`, `features/spatial/SpatialNavigator.test.tsx`.

Modified: `scene/FactoryWorld.tsx` (label provider/projector, shell visibility, slab occluders, `autoClear={false}` on the composer which also removes the Outline warning, image role and description), `scene/world/Architecture.tsx`, `scene/world/FloorLevels.tsx`, `scene/assets/AssetNode.tsx`, `scene/architecture/levels.ts` (slab holes), `scene/architecture/building.ts` (building id on roof/upper groups), `scene/utils/floors.ts`, `scene/dev/main.tsx`, `store/factoryStore.ts`, `features/dashboard/FactoryWorldPage.tsx`, `features/spatial/FloorSelector.tsx`, `components/ui/primitives.tsx`, and the contrast token swap in `features/{dashboard,assets,maintenance,inventory,spatial}` and `components`. `scene/__tests__/floors.test.ts`: one test timeout raised to 30 s (it builds every floor geometry; it timed out at 5 s only under machine load).

## 3. Contract changes and design notes

### 3.1 drei `Html` root cause
`Html` creates a nested React DOM root per label and calls `root.unmount()` synchronously from a layout-effect cleanup (`node_modules/@react-three/drei/web/Html.js`, around line 156). When a label unmounts while React is committing, React reports "Attempted to synchronously unmount a root while React was already rendering". Fix: labels are plain React DOM rendered by the page's own root. The scene only registers an anchor `Object3D`, and `LabelProjector` moves the DOM node each frame. Nothing is suppressed. Verified in the in-app browser (dev harness and the real app): no such console message appears (`read_console_messages` with pattern `unmount` returned nothing).

### 3.2 Store API (SESSION_PLAN §4.5, for Session A's voice UI)
All on `useFactoryStore.getState()`:
- `setFloorView({ buildingId, floorId | 'ALL', mode })`.
- `focusSpace(spaceId)`: shows the room's floor (un-hides it, switches a single-floor view to it) and flies the camera to the room.
- `focusAsset(assetId, opts?)`: selects the machine and brings its floor into view. A view set to `'ALL'` stays `'ALL'`; a single-floor view follows the machine, switching building if needed.
- `selectAsset` now also follows the floor, so a selection from the list, minimap or 3-D click behaves the same.
- Needs `setSpatialIndex(buildSpatialIndex(layout, assets))`, which `FactoryWorldPage` calls whenever the layout or assets change. Any page that hosts voice navigation without the Factory World page mounted must call it too.
- Announcements go to the `SpatialAnnouncer` live region.

### 3.3 Interface requests (orchestrator-owned files)
None required. `FloorView`, `FactoryWorldProps` and the contracts are used as they are. New scene props are still the local `FactoryWorldExtras` (`focusSpace`, `onActiveFloorChange`).

### 3.4 Dependencies
None added.

## 4. Tests, commands and results

All run in `frontend/` on the worktree.

| Check | Command | Label | Result |
|---|---|---|---|
| Frontend suite | `npx vitest run --maxWorkers=2 --testTimeout=60000 --hookTimeout=60000` | UNIT | **175 passed in 18 files** (baseline 153 in 15). The default worker pool timed out starting workers while other sessions saturated the CPU, so the reduced-worker form is the reliable one on this machine. |
| TypeScript | `npx tsc -b` | n/a | clean |
| Build | `npm run build` | n/a | OK (existing chunk and dynamic-import warnings only) |

New tests (22): slab openings (lift footprint, stair partial run ending at the top tread, landing not inside the hole, top-face area and no triangle inside any hole by geometry, no openings below the first floor, content hash changes when a shaft moves); legacy shell and per-building visibility; label culling, budget and slab occlusion; store actions (`setFloorView`, `focusAsset`, `focusSpace` nonce, follow rules, unknown ids, single-floor layouts); navigator grouping and a keyboard flow with live-region announcement.

Backend and services suites were not touched and not re-run.

## 5. Benchmark report (PERFORMANCE): NOT VALID, read before quoting

Fixed scenario: `http://localhost:5185/scene-dev.html?multi=1` (two-floor fixture), ALL floors, NORMAL, overview camera at its default pose, no selection, quality as chosen by the adaptive monitor, viewport 1440×900. Run `await window.__fvBench({ warmupMs: 4000, durationMs: 15000 })` in the page console; the result object records the data below.

Environment of the attempts: Windows 11, Intel Core i3-1215U, GPU "ANGLE (Intel UHD Graphics 0x46B3, D3D11)", Claude desktop in-app browser (Chromium 156), DPR 1.25.

Attempts (2026-12-05): 3.7, 1.8 and 6.5 fps, with p50 frame times of 50 to 66 ms but p95 around 1050 ms. A frame time of about 1015 to 1050 ms is the signature of background-tab timer throttling: the browser pane reported itself hidden and unfocused (`tabs_context`: "pane is currently hidden"; CPU load was 100 % from other sessions). **These runs do not measure the scene and must not be compared with the 46 fps baseline or the 40 fps target.** The adaptive quality monitor also dropped to medium/low during them, so they are not high quality either.

Scene-side figures that are not affected by throttling (same fixture, ALL floors): about 560 to 800 draw calls and 1.0 to 1.7 M triangles depending on the adaptive tier; 550 geometries; 145 to 162 textures; JS heap about 200 MB; 8 to 15 DOM labels in the layer (the old design kept every label as a separate nested React root).

To produce the valid measurement: foreground the app window, close other CPU-heavy work, load the URL above at 1440×900, select quality in the harness, run the command three times and keep the median. Not done in this session.

## 6. Accessibility report (ACCESSIBILITY)

Automated axe was not run (not installed; Session F owns it). Checks done:

Manual keyboard walkthrough (BROWSER-E2E, real app on 5185, two-floor revision published to `fv_up_e`, signed in as operator): focus the directory tab; ArrowRight moves to "Floors & rooms" (roving tabindex works); focus the CNC-C03 button; Enter selects it. Result: the asset drawer opens, the URL becomes `/assets/CNC-C03`, the live region reads "Selected CNC Milling Centre C, CNC-C03, First Floor", `aria-current` marks the floor-list and machine entries, and no console errors from the scene. The mouse was not needed. Not verified with a real screen reader (NVDA/JAWS/VoiceOver): not available here.

Covered by tests (jsdom): the same flow, Hide/Unhide floor announcements, Go to room.

Keyboard model: Escape ends guided navigation (outside inputs) and announces it; "Stop" remains a button. Camera mode and floor/mode selectors are radio groups with arrow keys. The 3-D canvas wrapper is `role="img"` with a description that points to the list alternatives, the label layer is `aria-hidden`, and its only control ("Navigate here") has `tabIndex=-1` because the list and drawer provide the same action.

Contrast notes (WCAG ratios computed from the design tokens in `index.css`, rounded): `graphite-500` on `graphite-800` 4.39 and on `graphite-700` 3.71 (fails 4.5 for small text) → replaced by `graphite-400` (6.56 / 5.55) in owned folders. `status-crit` on `graphite-700` is 3.93 (fails for small text) and 4.64 on `graphite-800`; it was not changed, check any small `status-crit` text placed on `-700` surfaces. `accent-600` text on dark surfaces is below 4.5 (3.7 to 5.0); not used as text in owned code. Label chip text (#98a3b3 on #10141b) 7.2, zone label 9.6.

Not done: browser zoom/reflow at 200 % and 400 %, responsive viewport sweep, screen-reader run, `prefers-reduced-motion` verified live in a browser (implemented and read per frame; the media query was not toggled).

## 7. Blockers and unverified

- Valid fps benchmark (section 5).
- The Factory World page was observed at 1440×900 only.
- Occlusion is slab-based, not a raycast; labels inside a room are not hidden by walls.
- Stairs whose run ends in a polygon (non-rectangular) footprint: holes are clipped to the footprint bounding box only.
- Pre-existing, not mine: opening the app while the voice WebSocket reconnects against a saturated backend made `/api/factory/layout` appear to hang for over a minute once; it recovered after a restart. Not diagnosed.
- Pre-existing orchestrator-owned `app/**` was not audited for accessibility (sign-in, top bar).

## 8. Manual validation steps

1. `cd frontend; npm ci; npx vitest run --maxWorkers=2; npx tsc -b; npm run build`.
2. Dev harness: `npx vite`, open `/scene-dev.html?multi=1`, click the hide toggle next to Ground Floor: machines, roofs and upper walls of the Main Factory disappear; open the console: no "synchronously unmount" error.
3. App with a two-floor revision: Factory World → "Floors & rooms" tab → pick a machine with Enter; check the live-region text and the floor highlighted; press Escape during a guided route.
4. Shaft openings: set the view to First Floor with CUTAWAY and look at the slab edge over Stair A and Lift 1.

## 9. No-secrets confirmation

No credentials, tokens or `.env` values were read into output, written, or committed. The demo-login tokens used for the browser run were not recorded.
