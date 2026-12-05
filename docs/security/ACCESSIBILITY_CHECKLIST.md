# Manual accessibility checklist (NOT RUN by automation)

The axe scan (`frontend/e2e/accessibility.e2e.ts`) is only the automated part. Record device, browser, assistive tech and date for each run in `EVIDENCE_MATRIX.md` §2.

## Keyboard only (no mouse)
- [ ] Skip link works; tab order follows the visual order on every page.
- [ ] Sign in with a role, open Maintenance, expand the voice panel, type a report, send, confirm (typed or push-to-talk with Space).
- [ ] Studio: select an object, move/resize with the keyboard, save, validate, publish (admin).
- [ ] Knowledge: upload dialog, review, approve (focus is trapped in dialogs and returns to the trigger on close; Esc closes).
- [ ] The 3-D canvas has a keyboard/list alternative (asset directory, search, "Focus room…") for every action.
- [ ] Visible focus indicator everywhere (not removed by styles).

## Screen reader (NVDA + Firefox/Chrome, or VoiceOver)
- [ ] Page titles and landmarks (`main`, `nav`, `header`) announced; headings in order.
- [ ] Work-order status changes and agent replies are announced through live regions without stealing focus.
- [ ] Buttons have accessible names that contain their visible text (open finding: Knowledge SOP buttons, see ACCESSIBILITY_REPORT).
- [ ] Tables/lists in Approvals, Inventory, Audit have headers and sensible reading order.

## Visual
- [ ] 200 % zoom and 400 % reflow (320 px wide): no loss of content or function.
- [ ] Contrast ≥ 4.5:1 for text, 3:1 for UI components (open findings: three `color-contrast` cases).
- [ ] `prefers-reduced-motion`: floor changes and route guidance remain understandable without animation.
- [ ] Information is never conveyed by colour alone (status chips carry text).

## Voice
- [ ] Typed alternative to every voice action; microphone permission denial is explained; transcripts are readable.
