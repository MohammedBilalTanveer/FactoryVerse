# Release verification matrix

Status labels: **IMPLEMENTED** (code exists), **TESTED_LOCAL** (automated test or manual run on this machine), **TESTED_PUBLIC** (run against the public Render/Vercel deployment), **NOT_VERIFIED** (do not credit).
Last updated 2026-12-06. Nothing below is labelled TESTED_PUBLIC unless it was actually run against the public URLs.

| Area | Item | Status | Evidence / gap |
|---|---|---|---|
| Voice-first command layer | Typed `ui.navigate_page` + `ui.show_summary` frames, strict page/param allow-list (`commandRegistry.ts`) | TESTED_LOCAL | 4 vitest tests (unknown pages, URL-like values, bad params dropped); browser run: "show me all fault reports so far" opened `/maintenance?tab=fault-reports`, card shown; "only the unresolved ones" reused the previous topic and opened `…&unresolved=true` |
| | Read-only gateway tool `show_overview` (fault reports, work orders, approvals) | TESTED_LOCAL | `services/tests/test_read_overview.py` (classifier positives and negatives, no writes, follow-up); tool latency 28–81 ms in the browser run; declared in Gemini Live tools and prompt |
| | Gemini Live actually choosing `show_overview` from spoken audio | NOT_VERIFIED | Needs a real microphone session |
| | Hindi / Kannada phrasing of overview questions | IMPLEMENTED | Keyword lists include Devanagari, Kannada script and romanised words; only a few unit cases, no native-speaker review |
| Backend aggregates | `GET /api/fault-reports/summary`, `unresolved` filter, one SQL definition of "unresolved" | TESTED_LOCAL | `backend/tests/test_fault_report_summary.py` (3 tests: state matrix counts equal list counts, cancelled work order returns report to unresolved, invalid status 422 + auth) |
| | Counts shown in the UI with real data | NOT_VERIFIED | The local DB had 0 fault reports during the browser run, so the card showed zeros |
| | Work order / approvals / inventory aggregates | IMPLEMENTED (work orders, approvals counted in the gateway from `GET /api/work-orders`) | Inventory overview not built |
| Frontend | Fault Reports tab driven by URL (`status`, `unresolved`), "Unresolved only" checkbox | TESTED_LOCAL | Browser run; no dedicated component test |
| | Summary card (dismissible, `role=status`, SIMULATED badge field, source, time), reset on sign-out / account switch | IMPLEMENTED | Reset wired in `AppShell`; card not screen-reader tested |
| | Full frontend suite | TESTED_LOCAL | 206 tests passed, `tsc` clean |
| Services | Full services suite | TESTED_LOCAL | 126 passed |
| Agent Runtime | Deployed agent works from a laptop | TESTED_LOCAL | 5 of 5 runs, 41–56 s each |
| | Render backend → Agent Runtime | TESTED_PUBLIC | 2026-12-06: after adding the invoker credentials as a Render secret file (earlier failure was `DefaultCredentialsError` in Render logs), typed fault → proposal MR-000001 (CNC-A01, HIGH) → confirm 200 → operator approve 403 → supervisor approve 200 → audit shows AGENT/OPERATOR/SUPERVISOR. Session mode GEMINI_LIVE. One run only, 90.7 s from cold start (Render wake-up plus agent; split not measured). Live audio not tested |
| | Fast read-only path separate from the 41–56 s workflow | TESTED_LOCAL | `show_overview` never calls the agent invoker |
| Gemini | Key works | TESTED_LOCAL | Only through Vertex express mode (`genai.Client(vertexai=True, api_key=…)`), model `gemini-3.8-flash`, after `roles/aiplatform.user` was granted. Plain Gemini API returns 403 |
| | Render `GEMINI_API_KEY` updated and Live/embeddings tested with the Vertex key | NOT_VERIFIED | |
| Voice quality | Real microphone, local | NOT_VERIFIED | See `VOICE_TEST_REPORT.md` |
| | Real microphone, Render | NOT_VERIFIED | |
| | Language accuracy (English, Hindi, Kannada, code-mix), noise, latency percentiles | NOT_VERIFIED | |
| RAG | Hybrid keyword + semantic retrieval | NOT_VERIFIED | Built; embeddings permission was missing earlier; app reports `KEYWORD_ONLY` |
| 3-D | Camera/floor fixes | TESTED_LOCAL | Browser + unit tests; frame rate not re-measured (31 fps / medium tier seen once in the plan view) |
| i18n | Six interface languages | TESTED_LOCAL (dictionaries only) | Not viewed per language in a browser; not reviewed by native speakers; voice stays en/hi/kn only |
| Accessibility / mobile | Screen reader, automated a11y audit, phone layouts | NOT_VERIFIED | |
| Security | Secret scan, RBAC tests | TESTED_LOCAL | Existing backend suites; no new security work in this round |
