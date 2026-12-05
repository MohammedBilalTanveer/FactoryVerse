# Upgrade Session Plan (Gate 0: contracts and ownership)

Orchestrator: the main FactoryVerse folder, branch `upgrade/factoryverse-quality-pass` (baseline commit `1c1097d`).
Sources: `docs/upgrade/FACTORYVERSE_UPGRADE_IMPLEMENTATION_PLAN.md` (the spec) and `docs/upgrade/FACTORYVERSE_PARALLEL_EXECUTION_PROMPT.md` (the session briefs, §2–§8). Baseline results: `docs/UPGRADE_BASELINE.md`.

## 1. Git rules (owner's instruction, overrides the brief)

- The git repository is **temporary and local only**. Never push, never add a remote, never merge into another branch.
- Commit only to your own branch. Commit messages are plain text: **no `Co-Authored-By` lines and no mention of Claude, AI or assistants** anywhere: not in commits, code, comments or docs.
- Never commit `.env`, `.venv`, `node_modules`, `dist`, `*.tsbuildinfo`, databases, caches or large artefacts.

## 2. Workspaces

| Session | Worktree | Branch | DB / test DB | Backend / Vite port |
|---|---|---|---|---|
| A Gemini Live + ADK | `..\FactoryVerse-upA` | `upgrade/gemini-live-agent` | `fv_up_a` / `fv_up_a_test` | 8131 / 5181 |
| B RAG evidence | `..\FactoryVerse-upB` | `upgrade/rag-evidence` | `fv_up_b` / `_test` | 8132 / 5182 |
| C Configuration + navigation | `..\FactoryVerse-upC` | `upgrade/configuration-navigation` | `fv_up_c` / `_test` | 8133 / 5183 |
| D Workflow integrity | `..\FactoryVerse-upD` | `upgrade/workflow-integrity` | `fv_up_d` / `_test` | 8134 / 5184 |
| E 3-D + accessibility | `..\FactoryVerse-upE` | `upgrade/3d-accessibility` | `fv_up_e` / `_test` | 8135 / 5185 |
| F Security / CI / QA | `..\FactoryVerse-upF` | `upgrade/security-qa` | `fv_up_f` / `_test` | 8136 / 5186 |

Each worktree has its own `.env` already pointing at its DBs and port. All sessions share the PostgreSQL cluster at 127.0.0.1:55432 (trust auth) and the Python venv `C:\Users\moham\OneDrive\Desktop\FactoryVerse\.venv`. Frontend `node_modules` are installed in C, E and F; any other session that needs them runs `npm ci` in its own `frontend/`. Never touch another session's DB or port.

## 3. File ownership (the actual repository paths)

| Session | Owns (may edit) |
|---|---|
| A | `services/voice/**`, `services/agent/**`, `services/config.py`, `services/tests/**`, `infra/agent-runtime/**`, `frontend/src/features/voice-ui/**`, `frontend/src/types/voice.ts` |
| B | `backend/app/services/knowledge/**`, the knowledge routes in `backend/app/api/routes/knowledge_inventory.py`, `backend/tests/rag/**`, `data/sops/**`, `frontend/src/features/knowledge/**` |
| C | `backend/app/services/layout/**`, `backend/app/services/navigation.py`, `backend/app/api/routes/layout_admin.py` and the layout/floor/space/navigation read routes, `backend/tests/test_layout.py`, `backend/tests/test_zz_layout_publish.py` (and new `backend/tests/test_layout_*.py`), `data/seed/factory_layout.json`, `frontend/src/features/factory-config/**` |
| D | `backend/app/services/{work_order_service,fault_reports,confirmation_validator,inventory,audit,events,idempotency,rules,maintenance,numbering,context}.py`, `backend/app/api/routes/workflow.py` and the fault/work-order/approval routes, `backend/tests/{test_work_orders,test_policy,test_events,test_units}.py` (and new `backend/tests/test_workflow_*.py`), `data/seed/{maintenance_history,spare_parts,approval_rules}.json` |
| E | `frontend/src/scene/**`, `frontend/src/features/spatial/**`, `frontend/src/features/dashboard/**`, `frontend/src/features/assets/**`, `frontend/src/features/maintenance/**`, `frontend/src/features/supervisor/**`, `frontend/src/features/inventory/**`, `frontend/src/components/**`, `frontend/src/store/**`, `frontend/src/hooks/useGuidedNavigation.ts`, `blender/**` |
| F | `.github/**` (new), `docker-compose.yml`, `scripts/**`, `backend/app/main.py`, `backend/app/core/**` except `permissions.py`, `backend/app/realtime/**`, new `backend/tests/security/**`, new `frontend/e2e/**`, new `docs/security/**` and the evidence reports |
| Orchestrator only | `backend/alembic/**` chain ordering, `backend/app/core/permissions.py`, `frontend/src/types/contracts.ts`, `frontend/src/types/spatial.ts`, `frontend/src/services/**`, `frontend/src/app/**`, `frontend/src/utils/roles.ts`, `frontend/package.json` + lockfile, `backend/requirements.txt`, `services/requirements.txt`, `README.md`, `docs/*.md` |

## 4. Shared contract decisions (Gate 0)

1. **Migrations.** Only sessions C, D and B may add one migration each, with fixed ids: C → `0004_layout_integrity.py`, D → `0005_workflow_integrity.py`, B → `0006_knowledge_quality.py`. Each sets `down_revision = "0003"` in its branch so its own tests run. The orchestrator re-chains them to 0003 → 0004 → 0005 → 0006 at integration. Each migration must be additive and reversible, with an upgrade/downgrade test and a populated-DB check. Model changes in `backend/app/models/entities.py` are allowed only for that session's own tables/columns, in a block commented `# [session X]`.
2. **Shared types.** `contracts.ts` / `spatial.ts` / `services/**` / `app/**` / `roles.ts`: do not edit. Write the exact additive change you need under "Interface requests" in your handover; until it is integrated, keep a local type in your own folder.
3. **Correction chain (D ↔ A).** D makes `POST /api/work-orders/proposals` with `supersedesWorkOrderId` the atomic correction path (supersede the old request, create the replacement linked to it, link the fault report, record the audit chain), with tests. A changes the voice gateway and offline orchestrator to call that one endpoint instead of supersede + propose. Both code against the existing request shape; D reports any new response fields in its handover.
4. **Deterministic clock (D).** Repeat-incident windows use an injectable clock (an env/setting such as `SCENARIO_NOW`, or a clock dependency). D documents the name; A and F use it in E2E/demo.
5. **Shared spatial state (E ↔ A).** E moves the floor view into `frontend/src/store/factoryStore.ts` with actions `setFloorView({buildingId, floorId|'ALL', mode})`, `focusSpace(spaceId)` and `focusAsset(assetId)` (the asset's floor is selected automatically). A's voice UI calls only these actions after an asset/location tool result. A must not edit the store; E must not edit `voice-ui`.
6. **Studio route graph (C ↔ E).** C may add layout-document fields (navigation nodes/edges editable, wall `isActive`, `allowOverlap`, door openings used for wall-crossing checks). These stay **additive and optional** so that E's renderer keeps working; C lists them as interface requests for `contracts.ts`.
7. **Security fixes in owned code.** F reports findings with severity and the owning session; it fixes only files it owns. Cross-owner fixes go into F's handover for the orchestrator to route.
8. **New dependencies.** Pre-approved, to be listed in your handover for the orchestrator to add to the manifests: F may add `@playwright/test` and `@axe-core/playwright` as frontend devDependencies. B may add a small pure-Python helper if justified. Anything else needs a request.

## 5. Evidence and hand-off

- Label every result with the §0.3 labels from the plan: UNIT, API-INTEGRATION, MOCKED-AI, OFFLINE-RULES, TYPED-LIVE, MIC-LIVE, CLOUD-RUNTIME, RAG-EVAL, BROWSER-E2E, SECURITY, ACCESSIBILITY, PERFORMANCE. Never present a mocked run as live.
- **Live Gemini:** the key in `.env` returns 403 `API_KEY_SERVICE_BLOCKED` for embeddings, and `.env` sets `GOOGLE_GENAI_USE_VERTEXAI` twice (last value = true). A real typed or Live call may or may not work. Try it once, record the exact outcome, and mark anything that fails `NOT RUN` / `BLOCKED` with the exact error. Never print credential values.
- Hand-off file: `docs/handover/upgrade-<A..F>.md` in your worktree, committed. It contains the 9 items in the brief §1.4: summary, files changed and why, commit hash and branch, contract changes, tests and exact commands, pass/fail/skip results, blockers and unverified items, manual validation steps, and a no-secrets confirmation.
- Before handing off, all suites you touched must be green: backend pytest, services pytest, vitest, `npx tsc -b`, `npm run build`, as relevant.
