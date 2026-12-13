# How FactoryVerse meets PS-02

**Challenge:** Build with Google Gemini, PS-02 Voice-Driven Agentic Workflow Automation.

The full text of the official brief is not in this repository. This page maps the project to the title of the challenge and the capabilities it names. Compare it with the official brief before submitting.

## The problem

A worker on a factory floor has their hands full when a machine fails. Reporting it usually means walking to a terminal, finding the right form, looking up the procedure and chasing an approval. FactoryVerse turns one spoken sentence into that whole process, with a person in control of every decision.

## Capabilities

| Capability | What the project does | Code | Tests |
|---|---|---|---|
| **Voice-driven** | Two-way speech through Gemini Live, with interruption, push-to-talk and a text alternative | `services/voice/`, `frontend/src/features/voice-ui/` | `test_gateway_live.py`, `test_voice_single_response.py`, `useVoiceSession.test.tsx` |
| **Agentic** | A Google ADK agent chooses among 13 tools to find the machine, gather evidence and propose work | `services/agent/agent.py`, `tools.py` | `test_agent_unit.py`, `test_invoker.py` |
| **Workflow automation** | Report → evidence → proposal → confirmation → approval → work order, with stock reservation | `backend/app/services/work_order_service.py` | `test_work_orders.py`, `test_workflow_integrity.py` |
| **Grounded answers** | Proposals cite approved procedures by version and section. If none is found, the assistant says so | `backend/app/services/knowledge/` | `backend/tests/rag/` |
| **Human control** | The worker confirms, a different supervisor approves. The agent has no tool to do either | `confirmation_validator.py`, role checks | `backend/tests/security/`, `test_workflow_integrity.py` |
| **Error recovery** | Corrections replace the old proposal in one step. Duplicates are refused and dropped connections resume | `services/voice/tools.py`, `live_bridge.py`, `idempotency.py` | `test_workflow_integrity.py`, `test_voice_single_response.py` |
| **Traceability** | Every change is stored with who, what and when, in the same transaction | `audit.py` | `test_audit_written_in_same_transaction_as_state` |
| **Visible result** | The 3D factory moves to the machine and shows live status | `frontend/src/scene/` | `offline-workflow.e2e.ts`, `world-labels.e2e.ts` |

## Where Google technology is used

| Technology | Use | State |
|---|---|---|
| Gemini Live API | Speech in and out, choosing tools | Works on the public site: voice runs on 7, 8 and 13 December 2026. The first used synthesised speech; the microphone of the other two was not recorded |
| Google ADK | The operations agent | Works with a real model |
| Google Agent Runtime | Hosts the deployed agent | Three complete runs from the public backend: two typed on 6 December 2026 (81 and 91 seconds) and one spoken on 7 December (33 seconds). For speed, backend rules answer when the machine is clear, as in the voice runs of 8 and 13 December |
| Gemini embeddings | Search by meaning in the knowledge library | Optional; the app uses keyword search when it is not available |

## Why the AI model is not in charge

- The backend calculates priority and the need for approval. A value suggested by the model is ignored.
- Confirmation needs the worker's own words and a one-time token that the model never sees.
- Document text is treated as data, so an instruction hidden in a procedure is not followed as a command.
- If the model is not available, the app says so and offers typed input.

## Show it in three minutes

The [demo script](DEMO_SCRIPT.md) has a path that gives the same result every time and needs no Google account.

What has not been proven is listed in [Known limitations](KNOWN_LIMITATIONS.md).
