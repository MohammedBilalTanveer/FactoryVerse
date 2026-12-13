/**
 * ACCESSIBILITY: automated axe-core scan (WCAG 2.0/2.1 A + AA tags) of the main pages, one role per page.
 *
 * - The full findings are written to test-results/a11y-<page>.json and attached to the report.
 * - The gate compares the number of violations per impact level with e2e/a11y-baseline.json. New violations fail the
 *   run; fixing violations lowers the baseline (edit the file). A baseline of 0 means the page is clean.
 * - Automated scans find roughly a third of accessibility problems. The manual keyboard / screen-reader checklist
 *   in docs/security/ACCESSIBILITY_CHECKLIST.md is still required and has NOT been run by this suite.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resetDemo, signIn, type DemoUser } from './helpers';

const here = dirname(fileURLToPath(import.meta.url));
const baselinePath = resolve(here, 'a11y-baseline.json');
type Counts = Record<string, number>;
const baseline: Record<string, Counts> = (() => {
  try { return JSON.parse(readFileSync(baselinePath, 'utf8')); } catch { return {}; }
})();
const UPDATE = process.env.A11Y_UPDATE_BASELINE === '1';
const measured: Record<string, Counts> = {};

const PAGES: Array<{ name: string; path: string; user: DemoUser; heading?: RegExp }> = [
  { name: 'sign-in', path: '/', user: 'operator.ravi' }, // handled specially: scanned before signing in
  { name: 'maintenance', path: '/maintenance', user: 'operator.ravi', heading: /Maintenance/ },
  { name: 'approvals', path: '/approvals', user: 'supervisor.meera', heading: /Approvals/ },
  { name: 'inventory', path: '/inventory', user: 'operator.ravi', heading: /Inventory/ },
  { name: 'knowledge', path: '/knowledge', user: 'supervisor.meera', heading: /Knowledge/ },
  { name: 'analytics', path: '/analytics', user: 'manager.arjun', heading: /Analytics|Operations/ },
  { name: 'configuration', path: '/configuration', user: 'admin.vikram' },
  { name: 'factory-world', path: '/', user: 'operator.ravi' },
];

test.beforeAll(async ({ request }) => {
  await resetDemo(request);
});
test.afterAll(() => {
  if (UPDATE) {
    mkdirSync(here, { recursive: true });
    writeFileSync(baselinePath, JSON.stringify({ ...baseline, ...measured }, null, 2) + '\n');
  }
});

for (const pg of PAGES) {
  test(`axe: ${pg.name}`, async ({ page }, info) => {
    test.setTimeout(240_000);
    test.skip(pg.name === 'factory-world' && process.env.E2E_WORLD !== '1',
      'NOT RUN: axe page.evaluate starves behind software-rendered WebGL (>4 min) in headless Chromium; run with E2E_WORLD=1 on a GPU-backed browser');
    if (pg.name === 'sign-in') {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: /Sign in with a demo role/ })).toBeVisible();
    } else {
      await signIn(page, pg.user, pg.path);
      await expect(page.locator('main').first()).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(pg.name === 'factory-world' ? 6000 : 1500); // let data and the canvas settle
    }
    // Text that is still fading in is measured with a fraction of its real contrast: scan the settled page.
    await page.evaluate(() => Promise.all(document.getAnimations()
      .filter((an) => an.effect?.getComputedTiming().endTime !== Infinity)
      .map((an) => an.finished.catch(() => undefined))));
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    const counts: Counts = { critical: 0, serious: 0, moderate: 0, minor: 0 };
    for (const v of results.violations) counts[v.impact ?? 'minor'] = (counts[v.impact ?? 'minor'] ?? 0) + 1;
    measured[pg.name] = counts;
    const summary = results.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
    const file = resolve(info.config.rootDir, '../test-results', `a11y-${pg.name}.json`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ page: pg.name, url: page.url(), counts, passes: results.passes.length, violations: summary }, null, 2));
    await info.attach(`axe-${pg.name}`, { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });
    console.log(`AXE ${pg.name}: ${JSON.stringify(counts)} (${results.passes.length} rules passed)`);
    if (UPDATE) return;
    const allowed = baseline[pg.name];
    expect(allowed, `no baseline for ${pg.name}; run once with A11Y_UPDATE_BASELINE=1`).toBeDefined();
    for (const level of ['critical', 'serious', 'moderate', 'minor']) {
      expect(counts[level], `${pg.name}: ${level} violations (${summary.filter((s) => s.impact === level).map((s) => s.id).join(', ')})`).toBeLessThanOrEqual(allowed[level] ?? 0);
    }
  });
}
