# Automated accessibility scan

This is a result of automated checks, not a statement that the app conforms to WCAG.

13 December 2026, axe-core, WCAG 2.0, 2.1 and 2.2 at levels A and AA, production build.

| Page | Violations before | Violations now |
|---|---|---|
| Sign-in | 0 | 0 |
| Factory World (3D) | not scanned | 0 |
| Maintenance | 1 | 0 |
| Approvals | 0 | 0 |
| Inventory | 0 | 0 |
| Knowledge | 2 | 0 |
| Analytics | 0 | 0 |
| Configuration | 1 | 0 |

"Before" is the accepted baseline from 6 December. Some of those problems had already been fixed in later interface work.

The browser tests now fail on any violation. The 3D page is skipped there, because software rendering in CI is too slow for the scan. It was scanned separately in Chromium with a real GPU.

Automated scans find only part of all accessibility problems. The manual checks that remain are in the [checklist](../security/ACCESSIBILITY_CHECKLIST.md).
