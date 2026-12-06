# Voice test report

**Result: no real-microphone testing has been done.** This file records what was and was not exercised so nobody credits voice accuracy that was never measured.

## What was run (2026-12-06)
* Typed input through the same gateway path that spoken turns use after transcription: "show me all fault reports so far" and "only the unresolved ones" (local, Chrome-based browser pane, supervisor account). Both produced `show_overview` tool calls (28 ms and 81 ms), a spoken-style reply built from backend data, a page navigation and a summary card.
* Automated: classifier tests for English and one romanised Hindi phrase; negative cases (file/raise a report, asset names, work-order numbers, "yes confirm").
* In the browser pane the microphone was blocked by the browser, so audio capture was not possible there.

## Not tested (manual gates)
| Gate | What to do |
|---|---|
| Local microphone | Open the app in Chrome, allow the mic, say each phrase in `docs/DEMO_SCRIPT.md` plus "show me all fault reports so far" and "only the unresolved ones"; note whether Gemini Live calls `show_overview` |
| Render microphone | Same on https://factory-verse.vercel.app against the Render backend (note cold start) |
| Languages | At least 10 phrases each in English (India), Hindi, Kannada and Hindi/Kannada–English code-mix; record transcript, tool called, correct or not |
| Noise | Repeat 5 phrases with fan/background speech; prefer push-to-talk |
| Latency | Record first-response time per turn from the latency panel; report median and worst, separately for tool-only and for the agent workflow (about 50 s today) |
| Native-speaker review | Hindi and Kannada UI strings and spoken replies |

Kannada and Hindi stay marked "validation pending" in the language menu until the table above has real results.
