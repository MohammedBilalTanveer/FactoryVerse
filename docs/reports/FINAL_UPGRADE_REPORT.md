# Final upgrade report

13 December 2026, compared with commit `004f86b`.

The repeated-voice defects are fixed and covered by tests, the security items in scope are closed, and the automated accessibility scan finds nothing on any page. The voice fixes have not been tried against the real Gemini service or with a person at a microphone.

## Results

| Check | Before | After |
|---|---|---|
| Backend tests | 527 passed, 3 marked as expected failures | 559 passed, none marked |
| Voice and agent tests | 130 passed | 153 passed |
| Frontend tests | 243 passed | 279 passed |
| Browser tests | 11 passed, 1 skipped | 11 passed, 1 skipped |
| Type check, build, secret scan | pass | pass |
| Known vulnerable packages | 0 (npm) | 0 (npm and Python) |
| Accessibility violations | 4 accepted, 3D page not scanned | 0, 3D page included |

One backend test is skipped in both columns because it calls the paid embedding service.

In the full run, one browser test failed: the scan of the Approvals page measured text that was still fading in. The scan now waits for animations to finish. The type check and all accessibility scans were then repeated three times and passed. The other browser tests were not repeated after that change, which only touches the scan.

One backend test, `test_telemetry_scenario_after_reset`, failed once in an earlier run and passed in every run since. The cause was not found.

## Voice: why answers were repeated or overlapped

There was never a second player. Several paths led to a second answer, or let old audio into a new session:

| Cause | Fix |
|---|---|
| A work order event arrived before the confirmation had returned, so it was announced twice | Such events wait until the outcome is known |
| Two tool calls in one message were answered separately | They are answered together, so the assistant speaks once |
| A repeated or cancelled tool call still ran | Each call ID runs at most once, and a cancelled call doesn't start |
| The same sentence was sent to the model under several names | It is sent once |
| An interruption closed the wrong turn, and turn numbers repeated after a reconnect | The spoken turn is tracked separately, and turn IDs are unique |
| Audio from an ended session could play in the next one | The player accepts one source and closes the old one on the audio thread |
| The microphone could stay on after a quick release or when the session ended | An outdated microphone request switches itself off |

A dropped connection no longer ends the session or loses a result, and a planned reconnect waits for the sentence to finish. Twelve of the 13 new single-response tests failed on the old gateway, and six of the new browser-side tests failed on the old client.

The gateway also opened the live events stream with the sign-in token in the address. A deployment with `WS_ALLOW_QUERY_TOKEN=false`, as in `render.yaml`, refuses that, so the assistant could not announce supervisor decisions there. It now uses one-time tickets.

## Security

- The sign-in token is no longer in the voice address.
- Voice has limits on sessions per user, message length, audio size and context. Internal errors stay on the server.
- Document uploads have time, page and paragraph limits, and unsafe document codes are refused.
- Roles are checked before the request body.
- CI fails on vulnerable packages instead of only warning.

Details and open items: [Security findings](../security/SECURITY_FINDINGS.md).

## Accessibility

- Muted text, badges and button states meet the contrast minimum.
- Changing page updates the title and moves focus to the content, unless the person is typing.
- Dialogs, form hints, tables and charts give screen readers the information they need.
- Camera flights become jumps when the system asks for reduced motion.

## 3D and speed

| Measurement | Before | After |
|---|---|---|
| 3D frame rate, Intel UHD graphics, 1440 × 900 | 55.7 to 58.9 fps | 55.3 to 58.5 fps |
| Database queries, 5 work orders | 8 | 2 |
| Database queries, 5 fault reports | 7 | 2 |
| Database queries, 11 documents | 13 | 3 |
| First page script, compressed | 111.9 kB | 112.1 kB |
| 3D world script, compressed | 447.6 kB | 447.9 kB |

The frame rate was already close to the 60 fps limit and did not change. It comes from two alternating runs per version. The 3D work was about reliability: the app keeps working when WebGL is missing, the 3D code fails or the graphics context is lost. These three cases have unit tests or code review only and were not triggered in a real browser.

No 3D asset was removed or changed.

## Found while taking screenshots

- Sample procedures were shown as "Ingestion: Pending" although they were ready. This was wrong data from the seed script.
- Category names overlapped on one Analytics chart and were skipped on another.

## Code structure

The longest functions and the largest class were split afterwards, without changing what they do.

| Code | Before | After |
|---|---|---|
| Layout validation | two functions, complexity 97 and 76 | one function per rule, in `rules.py` and `integrity.py`, none above 15 |
| Layout publishing | one function, complexity 34 | one function per table, in `apply.py` |
| Voice gateway | one file of 1,330 lines | six files, the largest 402 lines |

The old and new validation gave the same findings on 4,000 randomly broken layouts. Old and new publishing left the same table contents in eight scenarios. The frontend now has a linter (`npm run lint`), and the Python rules in `ruff.toml` include a limit on function complexity. CI runs both.

## Project and documentation

- The test script no longer resets the development database. A full run left its record counts and latest entries unchanged.
- The README is shorter and has real screenshots. Old claims about Gemini and the deployed agent are corrected.
- New: [challenge alignment](../PROBLEM_STATEMENT_ALIGNMENT.md), [three-minute demo](../DEMO_SCRIPT.md), [contributing guide](../CONTRIBUTING.md) and an [asset manifest](../assets/asset-manifest.json).
- Reports from earlier rounds were removed from the repository.
- The GitHub ZIP was already 4.87 MB, not 42 MB.

## Not done

| Item | Reason |
|---|---|
| Voice with the real Gemini service | Paid service |
| A person at a microphone, Hindi and Kannada speech, screen readers | Needs a person |
| Docker check | Not run in this round. The last recorded run passed on 5 December |
| Deployment | Left to the owner. The public site still runs the old version |
| Smaller full clone | Needs a history rewrite |
| Complete revision of `FEATURES_IN_DEPTH.md` | It is a long reference from 6 December. Where it differs, the newer documents apply |
| Official PS-02 text | Not in the project, so the alignment page should be compared with it |

## Before you deploy

Deploy the backend before the frontend. The new frontend signs in to voice in a way the old backend doesn't understand, while the new backend accepts both.
