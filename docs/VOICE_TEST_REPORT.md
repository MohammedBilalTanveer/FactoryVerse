# Voice test report

**Result: Gemini Live works on the public site. The kind of microphone was never recorded, so no real-microphone accuracy is claimed.** See the update of 13 December at the end. This file records what was and was not exercised so nobody credits voice accuracy that was never measured.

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

---

## Update 2026-12-06 (later): BROWSER_AUDIO run with real Chrome

**Evidence category: `BROWSER_AUDIO` — not `MIC_LIVE`.** Real Chrome (not the in-app pane), real `getUserMedia` capture, real AudioWorklet encoding, real WebSocket to the local gateway, real Gemini Live session (model `gemini-3.8-live`). The only synthetic part is the microphone: Chrome's fake capture device (`--use-fake-device-for-media-stream --use-file-for-fake-audio-capture`) played a WAV generated with a Windows text-to-speech voice (US English). No human voice, no room acoustics, no microphone hardware were involved.

| Case | Spoken (TTS) | Outcome |
|---|---|---|
| Push-to-talk, overview | "Show me all fault reports so far" | 251 audio frames (160 KB) sent; Live transcribed it (the looping fake device repeated the sentence twice); `show_overview` tool call; `ui.navigate_page` to `/maintenance?tab=fault-reports`; summary card shown; model audio reply 233 KB received (32 frames); state returned to `listening` |
| Push-to-talk, fault report | "The CNC milling centre A is vibrating badly and making a grinding noise" | 233 frames (148 KB) sent; transcript "CNC milling center A is vibrating badly and making a grinding noise." ; `run_factory_workflow` → asset resolved CNC-A01 → telemetry, history, SOP, parts → fault report FR-000001 → proposal MR-000001 awaiting confirmation; camera navigated to the machine; spoken read-back 876 KB of model audio |

What this proves: the browser audio path (capture, encoding, stream end on release, upload), Live transcription of clear English speech, tool selection from speech, the read-only and the action paths, UI navigation, and audio playback frames arriving. Local backend ran with offline-rules agent mode, so the proposal came from the offline orchestrator, not the cloud Agent Runtime.

What it does NOT prove: a human voice, accents, noise, microphone hardware, Hindi or Kannada speech (no installed TTS voice for those, so none was tested), continuous mode, interruption (barge-in), reconnect, whether the audio is actually audible (frames were received; speaker output was not heard), or the Render deployment.

Reproduce: `node mic_test.cjs fault|overview` from the session scratch folder (needs system Chrome, the local stack on 5180/8130, and the two WAV files); see the commands in this report's source session. Still `NOT_VERIFIED` for `MIC_LIVE`: every physical-microphone row above.

---

## Update 2026-12-13: voice run on the public site, current version

Sources: the backend log, the request record and the audit trail of https://factory-verse.vercel.app, read on the same evening. Commit `a4a2316`.

| Item | Value |
|---|---|
| Time | 13 December 2026, 23:00 to 23:02 IST |
| Speech mode | `GEMINI_LIVE`, `gemini-3.8-live` |
| Input | Voice, language `en-IN`. The log doesn't record the browser or the kind of microphone |
| Reported by | The project owner, who says the workflow behaved as expected |
| Recognised sentence | "In robotic welding cell there is a lot of vibration. I want to issue a report." |
| Machine and fault | Robotic Welding Cell `ROB-W01`, vibration |
| Evidence read | Simulated telemetry (coolant temperature warning), maintenance history, procedures, parts. No approved procedure matched this fault |
| Proposal | `MR-000003`, priority HIGH, about 15 s after the workflow started |
| Prepared by | Backend rules (the fast setting), not the agent on Agent Runtime |
| Confirmation | By voice, recorded at 23:01 |
| Approval and work order | Approved by the demo supervisor in the app at 23:26:40. `WO-2026-000003` created one second later |

An earlier voice run, on 8 December at 01:17 IST, also ended in a work order: CNC Turning Centre B, "CNC turning B is vibrating", priority MEDIUM, confirmed by voice, `WO-2026-000002` created without approval because the rules didn't require it. Backend rules prepared that proposal too.

What this adds: English speech works on the public site from report to voice confirmation, after the voice fixes of 13 December, and the request then became an approved work order.

What it does not show: recognition accuracy, Hindi or Kannada speech, accents, noise, interruption, or the deployed agent on the current version.
