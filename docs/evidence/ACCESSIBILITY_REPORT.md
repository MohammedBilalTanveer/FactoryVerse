# Automated accessibility scan (axe-core, ACCESSIBILITY label)

Run: `cd frontend; npx playwright test -c e2e/playwright.config.ts accessibility` against backend 8136 (offline mode, migrated + seeded DB) and Vite 5186.
Rules: WCAG 2.0 A/AA, 2.1 A/AA. Gate: per-page baseline in `frontend/e2e/a11y-baseline.json` (new or worse violations fail; `A11Y_UPDATE_BASELINE=1` rewrites it). 0 critical on any page.

| Page | Violations | Detail |
|---|---|---|
| sign-in | 0 | |
| maintenance | 1 serious | `color-contrast`: white text on `.bg-accent-600` button |
| approvals | 0 | |
| inventory | 0 | |
| knowledge | 2 serious | `color-contrast`; `label-content-name-mismatch` on 9 SOP buttons (accessible name does not contain visible text) |
| analytics | 0 | |
| configuration | 1 serious | `color-contrast` on `.duration-150` element |
| factory-world (3-D) | **NOT RUN** | axe starves behind software-rendered WebGL (>4 min); run with `E2E_WORLD=1` on a GPU machine |

Owners: contrast tokens and button names are frontend (Session E / Studio C for Configuration). Fix, then rerun with `A11Y_UPDATE_BASELINE=1` to tighten the baseline.

Automated checks find roughly a third of issues. Manual keyboard, screen reader, zoom and reduced-motion checks are **NOT RUN**: see `docs/security/ACCESSIBILITY_CHECKLIST.md`.
