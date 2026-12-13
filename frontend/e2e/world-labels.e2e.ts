import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers';

async function checkMap(page: Page, requireLabels = true) {
  await expect.poll(() => page.evaluate((requireLabels) => {
    const labels = [...document.querySelectorAll('[data-scene-label]')]
      .filter((el) => getComputedStyle(el).visibility === 'visible');
    if (requireLabels && !labels.length) return ['no visible labels'];
    const boxes = [...document.querySelectorAll('[data-map-overlay]')]
      .filter((el) => el.checkVisibility())
      .map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
    const collisions: string[] = [];
    for (const label of labels) {
      const r = label.getBoundingClientRect();
      if (boxes.some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)) {
        collisions.push(label.getAttribute('data-scene-label')!);
      }
      boxes.push(r);
    }
    return collisions;
  }, requireLabels), { timeout: 60_000 }).toEqual([]);
}

test('map tags leave room for adjacent tags, the voice panel and asset details', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page, 'operator.ravi', '/');
  await checkMap(page);
  await expect(page.getByTestId('world-loader')).toHaveCount(0, { timeout: 60_000 });
  await page.getByRole('button', { name: /Expand voice panel/ }).click();
  await expect(page.getByRole('tab', { name: 'Conversation' })).toBeVisible();
  await checkMap(page, false);
  await page.getByRole('button', { name: 'Collapse voice panel' }).click();
  const labels = page.getByRole('button', { name: 'Map labels' });
  await labels.click();
  await expect(page.locator('[data-scene-label]')).toHaveCount(0);
  await labels.click();
  await checkMap(page);
  const directory = page.getByRole('complementary', { name: 'Asset directory' });
  await directory.getByRole('textbox', { name: 'Filter assets' }).fill('CNC-A01');
  await directory.getByRole('button', { name: /CNC-A01/ }).first().click();
  await expect(page.getByRole('complementary', { name: 'Asset details' })).toBeVisible();
  await checkMap(page, false);
  await page.getByRole('button', { name: 'Close panel' }).click();
  await page.getByRole('button', { name: 'Collapse asset directory' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Asset Explorer' })).toBeInViewport();
  await checkMap(page);
  await page.setViewportSize({ width: 320, height: 700 });
  const explorer = await page.getByRole('button', { name: 'Asset Explorer' }).boundingBox();
  const floors = await page.locator('summary[data-map-overlay]').boundingBox();
  if (floors && explorer) {
    expect(explorer.y).toBeGreaterThanOrEqual(floors.y + floors.height);
  }
  expect(errors).toEqual([]);
});
