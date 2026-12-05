# Session F test results (branch `upgrade/security-qa`, 2026-12-05)

Machine: Windows 11, Python 3.12.5, Node 22.13, PostgreSQL 17 (127.0.0.1:55432), Docker 28.3.3. Source: `pwsh scripts/run-all-tests.ps1` (record: `TEST_RUN_20261205-2159.md`, if present) plus the separate browser and Docker runs below. Labels are never merged.

| Label | Result | Baseline | Notes |
|---|---|---|---|
| UNIT + API-INTEGRATION (backend, excluding security and rag) | **134 passed** (181 s) | 154 passed + 1 skipped for backend as a whole | includes migration up/down/up |
| RAG-EVAL (keyword mode) | **20 passed, 1 skipped** | included in 154 | 134 + 20 = 154 matches baseline; skip is the live-embedding case |
| SECURITY (new) | **197 passed, 3 xfailed** (67 s) | did not exist | xfail = SEC-04 ×2 (archive/page budget), SEC-07 (sopCode) |
| MOCKED-AI + OFFLINE-RULES + UNIT (services) | **67 passed** | 67 | |
| UNIT (frontend vitest) | **153 passed** | 153 | |
| typecheck (`tsc -b`) | clean | clean | |
| build (`npm run build`) | OK | OK | existing INEFFECTIVE_DYNAMIC_IMPORT warning for `apiClient` only |
| secret scan | 0 findings | — | `scripts/secret-scan.py` |
| BROWSER-E2E (OFFLINE-RULES) | **3 passed** (6.4 min, software WebGL) | none | run separately with Playwright; backend 8136, Vite 5186 |
| ACCESSIBILITY (axe) | 7 pages scanned, 0 critical, 4 serious | none | see `ACCESSIBILITY_REPORT.md`; factory-world NOT RUN |
| Docker compose verify | **19 passed, 0 failed** | NOT RUN | see `DOCKER_RUN.md` |
| pip-audit (backend requirements) | no known vulnerabilities | — | `services/requirements.txt` not audited |
| npm audit (all and `--omit=dev`) | 0 vulnerabilities | — | |

Notes
- The final `run-all-tests.ps1 -E2E -Docker` end-to-end run was not completed in a single pass: the first attempt was lost to a context reset. The default gates were rerun in full on the final code (table above); the browser suite and Docker verify were run separately on the same code, earlier the same day, before documentation-only changes.
- **NOT RUN**: TYPED-LIVE, MIC-LIVE, CLOUD-RUNTIME, live-embedding hybrid RAG, PERFORMANCE, factory-world axe scan, manual accessibility, TLS/WSS, backup/restore.
