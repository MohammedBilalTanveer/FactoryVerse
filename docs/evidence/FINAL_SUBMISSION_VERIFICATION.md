# Submission check

13 December 2026. Tested code: branch `main`, commit `a4a2316e8617dd9949681620a0c35718b117c57c`. The changes made after that commit are documentation and one extra step in the CI workflow. No application code changed.

## Test results

| Check | Result | Where |
|---|---|---|
| Backend and workflow | 559 passed, 1 skipped (it needs the paid embedding service) | Local run |
| Voice gateway and agent, with a simulated Gemini | 153 passed | Local run |
| Web application | 279 passed | Local run |
| Browser, end to end | 11 passed, 1 skipped (accessibility scan of the 3D page) | Local run |
| Docker Compose: build, migrate, sign in, restart, remove | 19 of 19 steps passed | Local run |
| All six CI jobs on the same commit | Passed | [Run 19](https://github.com/MohammedBilalTanveer/FactoryVerse/actions/runs/49116267760), [run 20](https://github.com/MohammedBilalTanveer/FactoryVerse/actions/runs/49136000000) |
| Known vulnerable packages | 0 in `backend/requirements.txt`, `services/requirements.txt` and npm production packages | Local run |
| Secrets in tracked files | 0 | Local run and CI |

No test is marked as an expected failure.

Tests that were not stable:

- The browser test of the 3D labels timed out once in the first full run, while other programs were using the computer. It then passed three times on its own and in a second full browser run.
- `test_telemetry_scenario_after_reset` failed once on an earlier day and has passed since. The cause was not found.

## Accessibility

Automated axe scans for WCAG 2.0, 2.1 and 2.2 at levels A and AA found no issues on eight pages. Seven are scanned in every browser test run. The 3D page is skipped there, because it is too slow without a graphics card, and was scanned separately. This is not a statement that the app conforms to WCAG. No person has tested it with a screen reader.

## Claims in the submission

| Claim | Evidence | Kind of evidence | Limit |
|---|---|---|---|
| The agent has 13 tools | `ADK_TOOL_FUNCTIONS` in `services/agent/tools.py`, `infra/agent-runtime/deployment.json` | Code | 12 single-purpose tools and one combined evidence tool |
| The agent is deployed on Google Agent Runtime and has worked from the public backend | Three recorded runs on 6 and 7 December 2026, [details](../AGENT_RUNTIME_DEPLOYMENT.md#7-the-public-backend-and-google-credentials) | Live runs | The public site reports `AGENT_RUNTIME`. With the fast setting on, backend rules answer when the machine is clear, as in the voice run of 13 December |
| A spoken report became work order `WO-2026-000001` | Recorded events of 7 December 2026 | Live run | The voice was synthesised and played through a virtual microphone |
| Gemini Live works on the current public version | Voice run of 13 December, `MR-000003`, [details](../VOICE_TEST_REPORT.md) | Live run | Confirmed by voice, approved at 23:26, `WO-2026-000003` created. Backend rules prepared the proposal. The kind of microphone was not recorded |
| Report to proposal took 32.6 s | The same events: 13.1 s in four tool calls, 19.5 s in model reasoning and hand-offs | One run | Not a benchmark |
| The right procedure is ranked first in 98% of searches | 60 answerable questions out of 74, keyword search | Automated test | The team wrote the questions |
| 55 to 58 frames per second | Two runs on one laptop, Intel UHD graphics, 1440 × 900 | Observation | Not a guarantee for other computers |
| About $0.14 per report now, $0.18 from January 2027 | The calculation below | Estimate | Token and speech amounts are assumptions |
| Time saved, fewer mistakes | None | Expected benefit | Not measured |

## Cost calculation

Public list prices read on 13 December 2026, before tax, for 1,000 reports a month.

| Item | Basis | Until 31 December 2026 | From 1 January 2027 |
|---|---|---|---|
| Vercel Pro, Render API, Render PostgreSQL | $20 + $25 + $19 | $64 | $64 |
| Gemini Live speech | 1 minute in at $0.005 and 1 minute out at $0.018 per report | $23 | $23 |
| Gemini 3.8 Flash | 40,000 tokens in and 4,000 out per report. $0.75 and $3.75 per million, then $1.50 and $7.50 | $45 | $90 |
| Agent Runtime | 90 s on 1 vCPU and 2 GiB per report | $3 | $3 |
| **Total** | | **$135, or $0.14 per report** | **$180, or $0.18 per report** |

Sources: [Gemini models](https://cloud.google.com/model-garden/pricing), [Agent Runtime](https://cloud.google.com/products/gemini-enterprise-agent-platform/pricing), [Vercel](https://vercel.com/pricing), [Render](https://render.com/pricing).

## Not proven

- Speech accuracy, Hindi and Kannada speech, accents and factory noise.
- The hosted agent after the 13 December update.
- Response-time averages or percentiles. There are only three agent runs and two runs with backend rules.
- Open security items: SEC-13, SEC-14, SEC-15 and SEC-17 in [Security findings](../security/SECURITY_FINDINGS.md).
