# Handover: Session C, Configuration Studio and physical navigation integrity

Branch `upgrade/configuration-navigation` (worktree `FactoryVerse-upC`), based on `1c1097d`. Nothing pushed or merged.

## 1. Summary

The Studio can now author a whole building. An admin adds a building, floors, zones, rooms, walls, doors, stairs, lifts and machines. They generate or hand-edit the route graph, and the server refuses any layout whose routes pass through solid walls.

- **Building and zone authoring.** `+ Building` creates the building, its ground floor and a main zone. `+ Zone` and a zone properties panel cover the rest.
- **Route graph editing.** Node and Edge tools on the plan, a Navigation tab with node and edge tables, a manual edge form and node and edge properties.
- **Candidate graph.** "Generate candidate graph" proposes room nodes, door nodes wired to both sides, outdoor links for ground-floor exterior doors, and landing links. It is shown for review and never overwrites authored data. Generation is frontend-only and deterministic. The backend still generates `APPROACH_<assetId>` nodes at publish.
- **Stairs and lifts.** Drawing or editing one creates and moves landing/lobby nodes and the `STAIRS`/`ELEVATOR` edges for the floors it serves. Removing it removes them.
- **Wall crossing.** An edge may cross a wall only through a door-kind opening at least 0.8 m wide. The server checks this exactly (`NAV_EDGE_CROSSES_WALL`). The Studio warns while you draw.
- **Machine moves.** Moving a machine re-derives `spaceId`, `floorId` and `zoneId` when exactly one room contains it, and carries its approach node. It never guesses between several rooms or none (a warning is shown).
- **Persisted overlap policy.** `allowOverlap` on a machine now survives save, publish and read. When it is set, `ASSET_COLLISION` becomes a warning.
- **Published-wall archive.** A published wall is archived with `isActive:false`. It disappears from the client layout and from route checks and stays in the admin draft. It can be restored.
- **Extra validation rules.** See section 4.

## 2. Files changed and why

Backend (commit `f8974cf`):

| File | Why |
|---|---|
| `backend/alembic/versions/0004_layout_integrity.py` | New. `assets.allow_overlap` Boolean, NOT NULL, default false. `down_revision="0003"`. |
| `backend/app/models/entities.py` | `Asset.allow_overlap`, in a `# [session C]` block. |
| `backend/app/services/layout/integrity.py` | New. All new validation rules. |
| `backend/app/services/layout/geometry.py` | `seg_wall_overlap`, exact segment/wall-slab clipping. |
| `backend/app/services/layout/validation.py` | Calls `integrity.check`. |
| `backend/app/services/layout/schema.py` | `Wall.isActive`, `Placement.allowOverlap` (optional, additive). |
| `backend/app/services/layout/document.py`, `admin.py` | Read and write `allowOverlap`. |
| `backend/tests/test_layout_integrity.py` | New. Unit tests (11). |
| `backend/tests/test_zzz_layout_integrity_api.py` | New. API integration tests: permission matrix incl. AGENT denial, wall crossing 422, `allowOverlap`, wall archive. |
| `backend/tests/test_platform.py` | One line outside my ownership: expected migration head `0003` to `0004`. Required by the new migration. |
| `backend/tests/test_zz_layout_publish.py` | Fixture landings moved so they sit within the new 1.5 m landing tolerance. |
| `backend/tests/manual/seedcheck.py`, `popcheck.py` | Manual checks: seed validates clean; populated-DB migration round trip. |

Frontend, all under `frontend/src/features/factory-config/` (commit `4cdb08f`, plus the E2E fixes in the final commit):

| File | Why |
|---|---|
| `nav.ts`, `nav.test.ts` | New. Pure routing helpers: landing sync, wall-crossing, candidate graph. |
| `reducer.ts`, `model.ts` | Zone, building, node and edge actions. Machine re-homing. Wall archive. |
| `studio.tsx`, `Toolbar.tsx`, `useShortcuts.ts` | Node (N) and Edge (G) tools, route-graph toggle, building and zone creation. |
| `Canvas2D.tsx` | Route-graph overlay, edge tool, archived-wall styling. |
| `PropertiesPanel.tsx`, `StructureTree.tsx`, `BottomTabs.tsx`, `NavigationTab.tsx` | Node, edge and zone panels; `+ Building` / `+ Zone`; the Navigation tab. |
| `api.ts`, `ConfigurationPage.test.tsx` | E2E fix: equipment-type response shape (section 7). |

Docs: `docs/handover/upgrade-C.md` (this file), `docs/handover/upgrade-C-e2e/*.jpg` (E2E screenshots).

## 3. Commits and branch

Branch `upgrade/configuration-navigation`:

- `f8974cf`: layout integrity, backend
- `4cdb08f`: Configuration Studio
- final commit: E2E fixes and handover (hash is in my reply message)

## 4. Contract changes (all additive and optional)

Layout document:

- `walls[].isActive` (default true). Inactive walls are ignored by the client, the 3-D world and route checks.
- `assetPlacements[].allowOverlap` (default false).
- No other document shape changes. `navNodes` and `navEdges` already existed.

Migration `0004_layout_integrity.py` adds `assets.allow_overlap`. Downgrade drops it, so overlap flags reset on downgrade. The seed validates clean (0 errors, 0 warnings). A populated DB survives downgrade and re-upgrade (9 assets preserved).

Deterministic ids:

- Landings: `<elementId>__<floorId>`.
- Room nodes: `ROOM_<spaceId>`.
- Door nodes: `DOOR_<wallId>_<openingId>`.
- Outdoor nodes: `OUT_<doorNodeId>`.
- Approach nodes: `APPROACH_<assetId>` (backend, at publish).

New validation finding codes, with objectType and floorId where applicable:

| Severity | Codes |
|---|---|
| Error | `ID_DUPLICATE`, `SPACE_CODE_DUPLICATE`, `BUILDING_NO_FLOOR`, `FLOOR_OUTSIDE_BUILDING`, `DIMENSION_INVALID`, `OPENING_OVERLAP`, `VERTICAL_LINK_INVALID`, `NAV_NODE_OUTSIDE_FLOOR`, `NAV_NODE_IN_WALL`, `NAV_EDGE_INVALID`, `NAV_EDGE_DUPLICATE`, `NAV_EDGE_CROSSES_WALL`, `NAV_OPENING_TOO_NARROW`, `ASSET_ZONE_MISMATCH`, `ASSET_SPACE_MISMATCH`, `ASSET_APPROACH_MISMATCH`, `SPACE_UNREACHABLE` |
| Warning | `ZONE_NAME_DUPLICATE`, `ZONE_OUTSIDE_BUILDING`, `WALL_OUTSIDE_FLOOR`, `OPENING_TOO_NARROW`, `NAV_NODE_KIND_UNKNOWN`, `NAV_NODE_OUTSIDE_SPACE`, `NAV_NODE_ELEVATION`, `ASSET_ELEVATION_MISMATCH` |

`SPACE_UNREACHABLE` is a warning for CORRIDOR and OPEN_AREA spaces. `ASSET_COLLISION` is downgraded to a warning when `allowOverlap` is set.

### Interface requests for `contracts.ts` (orchestrator-owned)

- `WallSegment`: add `isActive?: boolean`. The Studio reads it today through a local cast.
- `NavNode`: add optional `assetId?: string | null` if approach nodes are to be linked on the client.
- `Zone`: add a creation shape without the read-side `assetIds` / `statusSummary`.
- `LayoutFinding.objectType` and the Studio `ObjectType`: allow `'zone' | 'navnode' | 'navedge'`.
- `EquipmentTypeInfo` endpoint: type `GET /api/equipment-types` as `{ equipmentTypes: EquipmentTypeInfo[]; supportedModelKeys: string[] }`. The Studio now accepts both that and a bare array.
- `AssetPlacement.allowOverlap` and `Building.isActive` are already present.

Notes for the orchestrator's doc updates (not edited here): FEATURES_IN_DEPTH §8.8 and §13.9 should mention route-graph authoring, the candidate graph, landing sync, machine re-homing and wall archive.

## 5. Tests and exact commands

```powershell
# backend (real PostgreSQL; fv_up_c_test)
cd backend
..\..\FactoryVerse\.venv\Scripts\python.exe -m pytest tests -q

# frontend: run through PowerShell; vitest workers fail to start under Git Bash on this machine
cd frontend
npx vitest run
npx tsc -b
npm run build
```

## 6. Results

| Suite | Baseline | Now |
|---|---|---|
| Backend pytest | 154 passed, 1 skipped | 167 passed, 1 skipped |
| Frontend vitest | 153 passed | 170 passed (16 files) |
| `npx tsc -b` | clean | clean |
| `npm run build` | passes | passes (existing chunk-size and dynamic-import warnings only) |

New tests: 11 backend unit tests, the API integration file (permission matrix for operator, technician, supervisor, manager and agent; wall-crossing 422; `allowOverlap`; wall archive), 16 Studio tests (`nav.test.ts`), and 1 component test.

## 7. Browser E2E (in-app browser, backend :8133, Vite :5183)

Run as Vikram Nair (Plant admin). Screenshots are in `docs/handover/upgrade-C-e2e/`.

1. Create draft. `+ Building` "Annex Building" (footprint x 78..102, z -10..10). `+ Floor` "First Floor" at 5 m.
2. Draw rooms: Upper Lab on the first floor, Machining Bay and Assembly Bay on the ground floor, all in zone "Annex Building main area".
3. Draw an interior wall with a door, and an exterior west wall with a door. Draw stairs and a lift, each serving both floors. Landings and the `STAIRS`/`ELEVATOR` edges appear automatically (`01-stairs-two-floors.jpg`).
4. Place machine CNC-01 in the Machining Bay (`02-machine-placed.jpg`).
5. Navigation tab, "Generate candidate graph": 6 nodes and 9 edges proposed, reviewed, applied (`03-candidate-graph-review.jpg`).
6. Save. A 409 conflict dialog appeared (`04-conflict-409-dialog.jpg`); see the first limit in section 8. Chose "Overwrite with mine".
7. Validate: VALID, 0 errors, 0 warnings (`05-validate-valid.jpg`). Publish with a change summary (revision r2).
8. Route check against the live API from `ENTRANCE_WEST` to `CNC-01`: 156.22 m via site network, `OUT_DOOR_W_22_W_22_O1`, `DOOR_W_22_W_22_O1`, `ROOM_SP_11`, `APPROACH_CNC-01` (generated by the server at publish). To the first-floor space `SP_10`: 160.2 m via `STAIR_1__…` landings. With `avoid=STAIRS`: 190.59 m via `LIFT_2__…`, through the W_21 door.
9. New draft: dragged CNC-01 into the Assembly Bay. Its space switched to Assembly Bay automatically and its approach node moved with it (`06-machine-moved-space-reassigned.jpg`).
10. Validate: BLOCKED with `NAV_EDGE_CROSSES_WALL` (`ROOM_SP_11->APPROACH_CNC-01` passes through wall W_21) (`07-blocked-edge-crosses-wall.jpg`). Deleted that edge, connected `ROOM_SP_12` to `APPROACH_CNC-01` in the Navigation tab, saved, validated: VALID (`08-fixed-valid.jpg`). Published (r3). Route to CNC-01 now goes through the W_21 door into the Assembly Bay (170.65 m).

Studio bugs found by the E2E and fixed (final commit):

- **Machine tool crashed the page.** The backend returns `{equipmentTypes, supportedModelKeys}` but the Studio expected a bare array (`equipment.map is not a function`). `fetchEquipmentTypes` now accepts both. Regression test added.
- **Door tool did nothing on a wall.** The wall's own pointer handler swallowed the click. The door tool now adds the opening there.
- **Draw and place tools did nothing when started on top of a room or other object.** Handlers always stopped propagation. Only the select tool, the edge tool on a node and the door tool on a wall consume the event now.
- **Generated door nodes were not wired to rooms more than 0.8 m from the wall** (a door in a gap). The generator now probes up to 2.5 m. Regression test added.
- **Outdoor nodes could not be authored.** The Node tool now creates a site-ground `OUTDOOR` node (no floor) when clicked outside the footprint on the ground floor.

## 8. Blockers and unverified

- **Hot-reload artefact.** The 409 in step 6 came from a dev-server hot reload resetting the client's draft version while the server held v2. It is dev-only, and it showed the conflict dialog working.
- **Not shown in the browser:** published-wall archive and rollback. Both are covered by the API integration test and Studio unit tests, not by a browser run.
- **Multi-admin draft refresh** (reacting to `factory.draft_updated` events) is not implemented. A second admin sees a 409 on save instead.
- **Horizontal page scroll in the in-app browser.** The voice panel from another session widens the page to 1555 px and shifts the toolbar when focus moves. That is not Session C code, so it is left alone.
- The edit to `backend/tests/test_platform.py` is one line outside my ownership (migration head).

## 9. Manual validation steps

1. Start the backend (`uvicorn app.main:app --port 8133`) and the frontend with `API_TARGET=http://127.0.0.1:8133 DEV_PORT=5183 npx vite --host 127.0.0.1`.
2. Sign in as a Plant admin, open `/configuration`, Create draft.
3. Follow section 7. Validate should report VALID. Draw an edge across a wall and Validate should report `NAV_EDGE_CROSSES_WALL`.
4. After publish: `GET /api/navigation/route?fromNodeId=ENTRANCE_WEST&toAssetId=CNC-01` returns a route ending at `APPROACH_CNC-01`.

## No secrets confirmation

No credentials, tokens, `.env` files, databases, caches, `node_modules` or build output are committed. The browser session token was only read at runtime from the page and is not recorded anywhere.
