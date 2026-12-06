# UI/UX pass: what changed and what was verified

Scope: a first, targeted pass over the defects in `FACTORYVERSE_FINAL_UI_UX_OVERHAUL_AND_BUG_FIX_PROMPT.md`. It is not the full redesign that prompt describes; the "Not done" list below is explicit.

## Changes

| Area | Change | Files |
|---|---|---|
| Sleeping backend | Card appears when `/api/health` does not answer within 3 s ("backend is waking up, free plan, 30 to 60 s"), shows elapsed time, polls every 3 s, then refetches all queries and shows "Backend is awake". Re-checks every 20 s and when the tab becomes visible. | `app/BackendWakeCard.tsx`, `app/App.tsx` |
| Flicker | Removed `backdrop-filter` blur from panels floating over the WebGL canvas (re-blurring an animating canvas every frame flickers and is costly). Removed `background-attachment: fixed`. Pixel ratio no longer climbs back up (each change resized the canvas). The FPS readout got its own subscription so the once-a-second sample no longer re-renders the whole page and passes new props to the 3D scene. | `index.css`, `scene/FactoryWorld.tsx`, `features/dashboard/FactoryWorldPage.tsx`, `app/TopBar.tsx`, `features/voice-ui/AssistantSummaryCard.tsx` |
| Stale "Awaiting confirmation" | The drawer's Request tab label read the proposal snapshot taken when the proposal was created. After a voice confirmation the work order moved on in the query cache but the snapshot did not. The tab now reads the cached work order (version-guarded with `newer()`), the same source the request card already used. | `features/dashboard/FactoryWorldPage.tsx`, `features/maintenance/ProposalCard.tsx` |
| Asset Explorer | Titled "Asset Explorer", wider (288 px), rows show wrapped name, full status, asset ID on its own line and the work-order reference on its own line, selected row has an accent bar, full text in tooltip. | `features/dashboard/AssetDirectory.tsx`, `FactoryWorldPage.tsx` |
| Voice panel | Expanded panel is now tabs: Conversation (full width, input pinned), Agent activity (full tool names, Done/Failed/Running, duration, expandable result, failure count badge), Settings. Dock width adapts so it clears the minimap and the open details drawer. | `features/voice-ui/VoiceDock.tsx` |
| Mic status | "Listening" only while sound is actually arriving; silent open mic reads "Mic open, waiting for you to speak"; stale server "listening" with a closed mic reads "Ready". | `VoiceDock.tsx` |
| Fault modal | Releases a held microphone when it opens; darker backdrop. Dialog already traps focus, handles Escape and restores focus. | `features/maintenance/ReportFaultDialog.tsx`, `components/ui/Dialog.tsx` |
| Scene labels | Labels are kept out of the top toolbars and (selected card) out of the explorer; the selected card no longer repeats zone and model (the drawer has them). | `scene/labels/LabelLayer.tsx`, `scene/assets/AssetNode.tsx` |
| Header | Breadcrumb shrinks first so the navigation is not clipped; right group may shrink. | `app/TopBar.tsx` |

### Second pass

| Area | Change | Files |
|---|---|---|
| Floors & Rooms | Floors are collapsible cards (current floor highlighted); rooms with "Go to room"; machine rows show wrapped name, ID and status with an icon Navigate button. Accessible names unchanged. | `features/spatial/SpatialNavigator.tsx` |
| Plan view | Collapsible; the explorer grows into the freed space. | `FactoryWorldPage.tsx` |
| Asset drawer | Actions (Navigate, Report fault, Inspect) moved to a sticky footer; active work order shown as a card; removed the bottom padding that only existed to dodge the voice dock. | `features/assets/AssetDrawer.tsx` |
| Voice dock | Sits in the free band between the minimap and the open drawer instead of overlapping it. | `VoiceDock.tsx` |
| Phones (below 768 px) | Drawer becomes a bottom sheet above the dock, explorer is full width, minimap hidden; explorer hidden below 1024 px while the drawer is open. | `FactoryWorldPage.tsx`, `TopBar.tsx` |
| Regression test | Request-tab status follows the cached work order and ignores older copies (3 tests). | `hooks/useLiveRequestStatus.ts` (+ test) |

## Verification

- `npx tsc --noEmit`: clean.
- `npx vitest run`: 211 tests (206 existing, 2 for the wake card, 3 for the live request status), all passing. `vite build` succeeds.
- Layout measured in the in-app browser with the drawer open and the voice panel expanded: 1920x1080, 1366x768, 1024x768 and 390x844 show no horizontal scroll and no overlap between the voice dock, details drawer and explorer. 1440x900 inspected by screenshot (Floors & rooms tab, compact selected-machine card clear of the toolbars). Not tested: 1680x950 and 768x1024.
- Browser (in-app, software rendered): wake card checked by forcing the health request to fail (card, progress bar and text render correctly); Asset Explorer rows and the tabbed voice panel inspected at an emulated 1440x900.
- Not measured: the flicker fix is based on removing known causes, not on a before/after measurement on a real GPU. Please confirm on your machine.

## Not done

- No screenshot set under `artifacts/ui-review/`; the viewport matrix above is partial.
- Design-token consolidation, the Request Details sticky footer review, Maintenance/Approvals/Inventory/Analytics/Knowledge/Configuration page restyling, and an interactive mobile check of the toolbars (camera-mode and floor selector are wide at 390 px) are not done.
- Phone layout was verified by measuring boxes, not by visual review; the in-app browser pane crops 390 px screenshots.
- The `Agent:` header chip and the voice `Gemini Live` chip are separate indicators (agent execution vs voice transport) and are still labelled as before.
