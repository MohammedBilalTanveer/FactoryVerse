# Session D hand-over: work-order, correction and workflow integrity

Branch `upgrade/workflow-integrity`. Commit hash: `git log -1` on that branch (also given in the report that accompanied this hand-over).

## 1. Summary
- `POST /api/work-orders/proposals` with `supersedesWorkOrderId` is the atomic correction path: the old request is superseded, the replacement is created and linked, the fault report is re-linked, and audit and events are written, all in one transaction. A failed replacement (stock, validation, duplicate) rolls everything back, so the old proposal stays live with a valid token.
- Injectable scenario clock for repeat-incident windows and the work-order number year (section 4).
- Expired, never-actioned requests no longer block re-proposal for the same asset and category.
- Same-key concurrent retries replay the winner's response instead of returning a spurious 409.
- Work-order detail no longer leaks audit payloads to non-approvers.
- Inventory reserve and issue aggregate duplicate lines and never go negative.
- 35 new tests (API-INTEGRATION on PostgreSQL, concurrency, RBAC matrix, events).

## 2. Files changed
| File | Why |
|---|---|
| `backend/app/services/scenario_clock.py` (new) | `SCENARIO_NOW` env var and `override()` context |
| `backend/app/services/maintenance.py` | 90-day window uses the scenario clock (inclusive boundary) |
| `backend/app/services/numbering.py` | WO number year from the scenario clock |
| `backend/app/services/work_order_service.py` | correction ordering, creator check when linking an already-superseded request, fault-report inheritance, `work_order.correction_linked` audit on both sides, lazy expiry (`work_order.expired`), role-aware `detail` |
| `backend/app/services/idempotency.py` | rollback and replay when the handler loses a same-key race |
| `backend/app/services/inventory.py` | aggregate duplicate lines; issue clamped by reserved and on-hand |
| `backend/app/api/routes/workflow.py` | pass the caller's role to `detail` |
| `backend/tests/test_workflow_integrity.py` (new) | all new tests |

No migration was needed: `spare_parts` already has CHECK constraints (`on_hand >= 0`, `reserved >= 0`, `reserved <= on_hand`), which are the last line of defence. `0005_workflow_integrity.py` was NOT created.

## 3. Contract changes (for Session A and the orchestrator)
- Request shape unchanged. The gateway should call only `POST /api/work-orders/proposals` with `supersedesWorkOrderId` for corrections.
- Behaviour: 403 `FORBIDDEN` if a non-creator links to an already-superseded request; 409 `STALE_PROPOSAL` if the old request is no longer awaiting confirmation (including a concurrent correction that lost the race). The replacement's `faultReportId` is inherited from the old request when the asset is unchanged and none is given; when the asset changes, the old fault report returns to OPEN.
- Response fields unchanged. Persisted links: `supersedesId` on the replacement, `supersededById` on the old request.
- New audit actions: `work_order.correction_linked` (both entities; `after.supersededById` / `after.supersedesId`) and `work_order.expired`. Expired requests become CANCELLED with `cancelledReason` starting "Expired:" and emit `work_order.cancelled`.
- `GET /api/work-orders/{id}`: for roles other than SUPERVISOR/MANAGER, `audit` is a timeline only (`before`, `after`, `requestId`, `idempotencyKey` are null). Same shape; no type change. Interface requests for `contracts.ts`: none.
- Events: unchanged types. `work_order.superseded` carries `supersededById`; `work_order.proposed` carries `workOrder.supersedesId`.

## 4. Scenario clock
- Name: `SCENARIO_NOW` (ISO-8601 instant, e.g. `2026-12-04T09:00:00Z`), read on every call. Python: `app.services.scenario_clock.now()` and `with scenario_clock.override(dt):`.
- Affects only the repeat-incident window and the WO-number year. Token and approval expiry stay on real time.
- Window: a record exactly 90 days old counts (inclusive); 90 days plus 1 second does not. All times UTC.
- The seed history has absolute dates (CNC-A01 VIBRATION 2026-10-14, HYD-P01 2026-09-22). For demos and E2E after about 2027-01-12 set `SCENARIO_NOW=2026-12-04T09:00:00Z` in `.env`. An invalid value raises `ValueError`. Updating `.env.example` and the docs is for the orchestrator.

## 5. State-transition matrix
| From \ action | confirm | approve | reject | commit | cancel | supersede / correct | progress to IN_PROGRESS | progress to COMPLETED |
|---|---|---|---|---|---|---|---|---|
| AWAITING_WORKER_CONFIRMATION | creator (or AGENT for creator): CREATED, or PENDING when approval is required | 409 | 409 | 409 | creator, approver or AGENT-for-creator: CANCELLED | creator or AGENT-for-creator: SUPERSEDED; auto-CANCELLED when expired and a new proposal arrives | 409 | 409 |
| PENDING_SUPERVISOR_APPROVAL | 409 | SUPERVISOR/MANAGER, not creator or confirmer: CREATED (via APPROVED, same transaction) | SUPERVISOR/MANAGER: REJECTED | 409 | creator or approver: CANCELLED (AGENT denied); auto-CANCELLED when approval window expired and a new proposal arrives | 409 STALE_PROPOSAL | 409 | 409 |
| APPROVED (repair only) | 409 | 409 | 409 | SUPERVISOR/MANAGER: CREATED | 409 | 409 | 409 | 409 |
| CREATED | 409 | 409 | 409 | no-op | 409 | 409 | TECHNICIAN/SUPERVISOR/MANAGER: IN_PROGRESS | 409 |
| IN_PROGRESS | 409 | 409 | 409 | no-op | 409 | 409 | 409 | same roles: COMPLETED (stock issued) |
| COMPLETED, REJECTED, CANCELLED, SUPERSEDED | 409 | 409 | 409 | COMPLETED: no-op, others 409 | 409 | 409 (SUPERSEDED without successor: link by creator only) | 409 | 409 |

AGENT and PLANT_ADMIN always get 403 on approve, reject, commit and progress. OPERATOR and TECHNICIAN get 403 on approve, reject and commit. Inventory is reserved only inside the CREATED transition and issued only on COMPLETED. There is no release path, because CREATED orders cannot be cancelled.

## 6. Atomicity, events and exactly-once (realistic)
- State, audit rows, inventory rows, the idempotency record and the `domain_events` row commit in one transaction. The broadcast is queued on the session and published only from `after_commit`; any rollback (including the idempotency-loser path) discards it. Test: a 409 or 422 request publishes nothing.
- Guarantee: persisted exactly once. Live push is at most once per process: a crash between commit and publish loses the push, but the row remains. Clients recover with `GET /api/events?sinceEventId=` using the stable `eventId`. Duplicates are possible around reconnect, so consumers must de-duplicate by `eventId`.
- Audiences (server side, `events.visible_to`): `approval.*` only for SUPERVISOR/MANAGER (verified for OPERATOR, TECHNICIAN, PLANT_ADMIN, AGENT). Payloads contain no token, hash, idempotency key, password or utterance (tested). Audit detail is role-gated as in section 3.

## 7. Tests and results
Environment: PostgreSQL 17 at 127.0.0.1:55432, DB `fv_up_d_test`, shared venv.

```
cd backend
..\..\FactoryVerse\.venv\Scripts\python -m pytest -q tests/test_workflow_integrity.py
..\..\FactoryVerse\.venv\Scripts\python -m pytest -q
```

Result: full backend suite **189 passed, 1 skipped** (baseline 154 passed, 1 skipped). Labels: UNIT, API-INTEGRATION (real PostgreSQL), concurrency, SECURITY (RBAC matrix). 13 of the new tests failed before the fixes (correction audit link, fault-report inheritance, orphan-link creator check, clock x3, expiry wedge x2, same-key race x2, reserve aggregation, audit leak); the rest document invariants that already held (four-eyes, token single use, concurrent confirm, stock never negative, events after commit).
Not run: BROWSER-E2E, services pytest, frontend (outside this session's files).

## 8. Open items and risks
- The gateway change (Session A) is needed to use the atomic path; the old two-call flow still works.
- BROWSER-E2E with the voice session was not run.
- Client-side de-duplication and out-of-order handling of events is frontend work, not done here.
- Approval reasons remain visible to all roles in the `approvals` list of the detail view (unchanged, low sensitivity).

## 9. Manual validation
1. Propose on machine A, then propose on machine B with `supersedesWorkOrderId`. GET the old one: SUPERSEDED with `supersededById`; audit shows `work_order.correction_linked`.
2. Set `SCENARIO_NOW=2026-12-04T09:00:00Z`, restart, propose CNC-A01 VIBRATION: `evidence.repeatIncident` is true.
3. Set `confirmation_expires_at` in the past for a proposal, then propose again for the same asset and category: the first becomes CANCELLED "Expired".

No secrets, `.env`, databases or generated local state were committed.
