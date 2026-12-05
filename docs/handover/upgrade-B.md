# Upgrade B hand-over: Knowledge Library and RAG evidence quality

Branch `upgrade/rag-evidence` (worktree `FactoryVerse-upB`, DB `fv_up_b` / `fv_up_b_test`). Commit hash: see the final line of the session report (a hash cannot be written into the commit that contains this file).

## 1. Summary

* **Embedding 403 diagnosed.** The app built its embedding client from the API key whenever a key existed, ignoring `GOOGLE_GENAI_USE_VERTEXAI=true` (the last of the two duplicated lines in `.env`). That sends `BatchEmbedContents` to `generativelanguage.googleapis.com` with a key whose API restrictions block that method, hence `API_KEY_SERVICE_BLOCKED`. The client now follows the configured mode (`embeddings.auth_mode()`: Vertex + ADC when the flag is true and a project is set, else the key). Over Vertex + ADC a real call succeeded (see section 5).
* **Keyword retrieval misses fixed with general rules**: a reviewed query-normalisation lexicon (`normalize.py`: native Devanagari/Kannada with prefix matching for inflected forms, romanised words, English paraphrase groups, function-word lists, unmapped-word accounting) and a section-intent prior that ranks diagnostic/procedure sections above Scope/Safety/Tools/Acceptance/Escalation unless the query asks for that kind of content (this fixes the welding coolant ranking).
* **Golden set 20 -> 74 cases** (original 20 untouched), thresholds committed before tuning.
* **Ingestion hardened**: zip-bomb/path/entry limits, PDF page and text caps, chunk cap, stalled-ingestion recovery, provenance fields.
* **Honest fallback kept**: `KEYWORD_ONLY` with `modeReason`, plus a new secret-free `modeDetail` (for example `PERMISSION_DENIED`, `TIMEOUT`).
* No migration was needed (model, dimension, task and time were already persisted per chunk), so `0006_knowledge_quality.py` was **not** created.

## 2. Files changed and why

| File | Change |
|---|---|
| `backend/app/services/knowledge/normalize.py` (new) | Query normalisation to concept groups; original query kept for audit |
| `.../search.py` | Group-based coverage, section-intent prior, `modeDetail`, `queryNormalization` in the response |
| `.../embeddings.py` | Auth mode follows config; 30 s timeout; 3 attempts with backoff for 429/5xx/timeout/network (never for 403/400); vector validation (count, ragged, empty, NaN/inf, zero); error classes without provider text; counters; `smoke_test()`; identical chunk text embedded once and stored vectors reused |
| `.../retriever.py` | `SemanticResult.detail` |
| `.../documents.py` | Zip limits, chunk cap, stalled-ingestion recovery (`recover_stalled_ingestions`, re-ingest allowed once stale), provenance fields (`sourceType`, `fileChecksum`, `embeddingModel`, `updatedAt`, detail `sourceFileName`) |
| `.../extract.py` | PDF page and text limits |
| `backend/tests/rag/` | `golden.json` (74 cases), `thresholds.json`, `evaluator.py` (subsets, extra filters), `test_rag_eval.py`, new `test_normalize.py`, `test_embeddings_client.py`, `test_ingestion_boundaries.py`, `test_grounding_lifecycle.py`; `test_hybrid_logic.py` probe changed (see section 4); `test_live_hybrid_eval.py` now uses the app's auth path and tunes on dev + baseline only |
| `frontend/src/features/knowledge/*` | Test panel shows `modeDetail` and "Searched as"; detail panel shows source, file name, checksum, embedding model, last updated |

## 3. Evaluation (RAG-EVAL, KEYWORD_ONLY, real PostgreSQL, 74-case set; before = code at baseline commit)

Thresholds, fixed in commit `6034c54` before any ranking change (`backend/tests/rag/thresholds.json`): all-cases hit@1 >= 0.85, hit@3 >= 0.90, MRR >= 0.88, section and page accuracy >= 0.85; held-out hit@3 >= 0.80; baseline-20 hit@3 >= 0.889; trap pass rate 1.0, forbidden citations 0, filter violations 0.

| subset | cases | hit@1 | hit@3 | MRR | section acc. | page acc. | traps |
|---|---|---|---|---|---|---|---|
| ALL | 74 | 0.767 -> 0.983 | 0.767 -> 1.0 | 0.767 -> 0.992 | 0.717 -> 0.967 | 0.75 -> 1.0 | 12/12 -> 12/12 |
| original 20 | 20 | 0.889 -> 1.0 | 0.889 -> 1.0 | 0.889 -> 1.0 | 0.833 -> 1.0 | 0.833 -> 1.0 | 2/2 -> 2/2 |
| dev | 41 | 0.742 -> 0.968 | 0.742 -> 1.0 | 0.742 -> 0.984 | 0.677 -> 0.935 | 0.742 -> 1.0 | 8/8 -> 8/8 |
| held-out | 13 | 0.636 -> 1.0 | 0.636 -> 1.0 | 0.636 -> 1.0 | 0.636 -> 1.0 | 0.636 -> 1.0 | 2/2 -> 2/2 |
| native script | 10 | 0.0 -> 0.875 | 0.0 -> 1.0 | 0.0 -> 0.938 | 0.0 -> 0.875 | 0.0 -> 1.0 | 2/2 -> 2/2 |
| mixed language | 9 | 0.667 -> 1.0 | 0.667 -> 1.0 | 0.667 -> 1.0 | 0.667 -> 1.0 | 0.667 -> 1.0 | n/a |
| paraphrase | 7 | 0.571 -> 1.0 | 0.571 -> 1.0 | 0.571 -> 1.0 | 0.286 -> 0.857 | 0.571 -> 1.0 | n/a |
| English | 19 | 1.0 -> 1.0 | 1.0 -> 1.0 | 1.0 -> 1.0 | 1.0 -> 1.0 | 1.0 -> 1.0 | n/a |
| filter | 7 | 1.0 -> 1.0 | 1.0 -> 1.0 | 1.0 -> 1.0 | 1.0 -> 1.0 | 1.0 -> 1.0 | 4/4 -> 4/4 |

Forbidden citations 0 and filter violations 0 before and after. On the original 20 cases the previous documented baseline was hit@1 0.889, section/page 0.833; the three named misses (Devanagari conveyor, "shaking head" paraphrase, welding coolant section) are all fixed. Remaining first-hit imperfections (dev set): `native-hi-press-pressure` (rank 2, a LOTO chunk ahead), `native-hi-welding-hot` and `para-belt-jammed` (right document, section outside the accepted set).

**Caveats.** (1) The held-out cases were written before the lexicon and their rows were not inspected while tuning, but the same author wrote queries and lexicon, so held-out is not blind; treat 1.0 as an upper bound. (2) 11 documents, about 65 chunks: small. (3) The lexicon is a reviewed word list, not a translator; unknown native words count against coverage, so unknown vocabulary yields `found:false` rather than a guess. (4) **HYBRID has no evaluation numbers**: `KNOWLEDGE_SEMANTIC_MIN` (0.75) is still untuned and the hybrid threshold in `thresholds.json` has never been exercised.

## 4. Contract changes (additive; for the orchestrator to put into `docs/API_CONTRACTS.md` / `contracts.ts`)

* `POST /api/knowledge/search` response adds `modeDetail: string|null` and `queryNormalization: {script, terms[{source, words[], unmapped}], rules[]}`. `mode` and `modeReason` are unchanged.
* Document summary adds `sourceType` (`UPLOADED_FILE`|`SEEDED`), `fileChecksum`, `embeddingModel`, `updatedAt`; detail adds `sourceFileName`. The frontend types declare them optional (local to `features/knowledge/api.ts`).
* New `modeReason` values: none. New `modeDetail` classes: `PERMISSION_DENIED`, `RATE_LIMITED`, `UPSTREAM_ERROR`, `TIMEOUT`, `NETWORK`, `BAD_REQUEST`, `MALFORMED_RESPONSE`, `DIMENSION_MISMATCH`, `NON_FINITE_VALUES`, `ZERO_VECTOR`.
* Behaviour: DOCX uploads now return 415 for unsafe entry paths, too many entries or abnormal compression ratio, and 413 when the expanded size exceeds 100 MB. Re-ingest is allowed for an ingestion stuck in PROCESSING for more than 10 minutes.
* **Interface requests**: (a) F/orchestrator: call `documents.recover_stalled_ingestions(db)` once at application start-up (`backend/app/main.py` is F's). (b) Orchestrator: add the optional fields above to the shared types if the shared contracts mirror knowledge responses. (c) A (services): the agent tool may surface `queryNormalization`/`modeDetail`; not required.
* `test_hybrid_logic.py`: the paraphrase "machine head is shaking..." used to be the "no keyword overlap" probe; it is now found by keyword search, so the probe was replaced by a phrase with no overlap and a regression test asserts the old paraphrase is found keyword-only.

## 5. Real embedding outcome (TYPED-LIVE, label: real API)

| Attempt | Result |
|---|---|
| App path before the fix (API key; `generativelanguage.googleapis.com`, `BatchEmbedContents`) | 403 `PERMISSION_DENIED`, reason `API_KEY_SERVICE_BLOCKED`, 318 ms |
| Developer API key forced explicitly | the same 403, 234 ms |
| Vertex AI + ADC (`GOOGLE_CLOUD_PROJECT` set in `.env`, location `asia-south1`), model `gemini-embedding-001` | **OK**, vector dimension **3072**, first call 8.9 s; batches of 2, 5 and 50 texts all OK (7.7 s, 0.7 s, 3.0 s) |
| Later runs (`test_live_hybrid_eval`, `smoke_test()`) over the same Vertex path | **BLOCKED**: `TransportError(SSLError(SSLEOFError))` reaching `oauth2.googleapis.com/token` (ADC token refresh). `gcloud auth application-default print-access-token` also timed out, so this is a network/credential-refresh problem on this machine at that time, not a model or permission error |

Prerequisites for hybrid mode: `GOOGLE_GENAI_USE_VERTEXAI=true`, `GOOGLE_CLOUD_PROJECT`, working Application Default Credentials (`gcloud auth application-default login`), the Vertex AI API enabled on the project, and the model available in the chosen location. Alternatively a Developer API key whose API restrictions allow the Generative Language API embedding methods. `.env` defines `GOOGLE_GENAI_USE_VERTEXAI` twice; remove the first line to avoid ambiguity (not edited here).

**The full live hybrid evaluation did not complete, so no hybrid score exists and the semantic threshold is untuned.** To finish, once ADC refresh works: `RUN_LIVE_GEMINI=1 pytest backend/tests/rag/test_live_hybrid_eval.py -s` (writes `backend/tests/rag/live_eval_report.md`; it picks the threshold on dev + baseline cases and reports held-out separately). Hybrid is reported only when the query embedding succeeds and a candidate scores (unchanged).

## 6. Durable ingestion recommendation (document only)

Evidence: ingestion runs as an in-process FastAPI background task. A restart mid-ingestion left the row in `PROCESSING` forever and blocked re-ingest (reproduced in `test_stalled_ingestion_can_be_retried_and_recovered`). Documents are small (the 220 KB stress file ingests in seconds; limit 20 MB / 5000 chunks) and volume is low.

Recommendation: **do not add a queue/worker for the prototype.** The cheap fix is implemented: stale `PROCESSING` rows can be re-ingested and `recover_stalled_ingestions` marks them `FAILED: INTERRUPTED` (needs the start-up call in request (a)). Revisit a durable worker only if documents are routinely above ~50 MB or ingestion exceeds ~2 minutes, or if embeddings are enabled for large libraries. The smallest durable design then is a DB-backed job table (`status`, `attempts`, `locked_until`) polled by one worker thread with `SELECT ... FOR UPDATE SKIP LOCKED`, reusing `ingest_document` unchanged; no broker.

## 7. Tests and exact commands

All from `backend/` with the shared venv, against the test DB `fv_up_b_test`:

```
python -m pytest tests/rag -q                  # RAG suite
python -m pytest -q                            # full backend
RAG_EVAL_DUMP=out.json python -m pytest tests/rag/test_rag_eval.py -s   # numbers + per-case JSON
RUN_LIVE_GEMINI=1 python -m pytest tests/rag/test_live_hybrid_eval.py -s # live, needs working ADC
```
Frontend: `cd frontend; npx tsc -b; npx vitest run src/features/knowledge --pool=threads`.

Labels: UNIT (`test_normalize`, validation in `test_embeddings_client`), MOCKED-AI (`test_embeddings_client`, `test_hybrid_logic`: fake client and synthetic vectors, not proof of Gemini), API-INTEGRATION (`test_knowledge_api`, `test_ingestion_boundaries`, `test_grounding_lifecycle`), SECURITY (zip bomb, traversal, filename escape, injection text, AGENT denial), RAG-EVAL (`test_rag_eval`), TYPED-LIVE (section 5).

## 8. Results

See section 9 for the final counts of this checkout. Not run: live hybrid evaluation (blocked, section 5); services pytest (not touched); browser E2E for the Knowledge page (not run; only the existing component tests).

## 9. Final results of this checkout

* Backend `python -m pytest -q` (all of `backend/tests`, test DB `fv_up_b_test`): **244 passed, 1 skipped** (the skip is the live hybrid evaluation, which needs `RUN_LIVE_GEMINI=1`). Baseline was 154 passed / 1 skipped.
* `tests/rag` includes the keyword evaluation against the thresholds: passed (hit@1 0.983, hit@3 1.0, MRR 0.992).
* Frontend: `npx tsc -b` clean; `npx vitest run src/features/knowledge --pool=threads` 6 passed (the default fork pool timed out starting workers on this loaded machine; the threads pool is what ran). The full frontend suite and `npm run build` were not run (only the knowledge feature changed).

## 10. Blockers and unverified

* Hybrid retrieval: no evaluation, threshold untuned (section 5).
* Held-out set is not blind (section 3).
* The agent-side `mark_untrusted` lives in `services/agent` (session A); this session tested only the backend side: an approved document containing injection text is returned verbatim as a citation (a fixed key set, no extra channel) and retrieval changes no work orders or non-knowledge audit rows. The full "agent cannot gain authority" claim rests on A's tools and the existing `NEVER_FOR_AGENT` rule.
* Scanned PDFs: still rejected with a clear message ("no extractable text, OCR is not supported"); no OCR.
* DOCX page numbers remain approximate.

## 11. Manual validation steps

1. Knowledge Library, "Test query": try `हाइड्रोलिक प्रेस में दबाव ज्यादा है` and `the spindle is trembling and making a grinding sound`; the panel shows "Searched as: ..." and cites SOP-HYD-003 / SOP-CNC-014 with mode Keyword only.
2. Upload a PDF with no text: ingestion shows FAILED with the OCR message and cannot be submitted for review.
3. Open a document: source, file name, checksum, embedding model and last-updated are shown; seeded SOPs show "Seeded sample (no stored file)".
4. After ADC works, run the live command in section 7 and confirm mode HYBRID with a real model name.

## 12. No-secrets confirmation

No key, token or credential value was printed, logged, committed or written to a file. `.env` was read by the app only and not modified or committed; error classes exclude provider message text (tested). The failed live runs record only error classes.
