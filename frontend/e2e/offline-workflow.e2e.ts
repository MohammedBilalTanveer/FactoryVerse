/**
 * BROWSER-E2E (OFFLINE-RULES): typed fault report through the voice dock with the offline orchestrator.
 * No Gemini, no microphone. Every UI step is cross-checked against the backend API.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API, apiToken, resetDemo, signIn } from './helpers';

async function openDockAndWaitReady(page: Page) {
  const box = page.getByLabel('Type a message to the assistant');
  if (!(await box.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: /Expand voice panel/ }).click();
  }
  await expect(box).toBeEnabled({ timeout: 45_000 }); // enabled only once the offline voice session is connected
  return box;
}

async function say(page: Page, text: string) {
  await page.getByLabel('Type a message to the assistant').fill(text);
  await page.getByRole('button', { name: 'Send typed message' }).click();
}

type Order = { id: string; status: string; workOrderNumber?: string | null };
const list = async (request: APIRequestContext, token: string) =>
  (await (await request.get(`${API}/api/work-orders`, { params: { assetId: 'CNC-A01' }, headers: { Authorization: `Bearer ${token}` } })).json()) as Order[];

test.describe('typed offline workflow', () => {
  test.beforeEach(async ({ request }) => {
    await resetDemo(request);
  });

  test('report -> proposal -> confirm -> approval -> work order number; repeat report refused', async ({ page, request, browser }) => {
    test.setTimeout(420_000); // software-rendered WebGL makes the 3D view slow in headless CI
    const op = await apiToken(request, 'operator.ravi');
    const sup = await apiToken(request, 'supervisor.meera');

    await signIn(page, 'operator.ravi', '/maintenance');
    // honest offline label, never "live": the top-bar chip exists (shown only on 2xl screens) and the dock says so
    await expect(page.getByText(/Agent: rules, no LLM/)).toBeAttached();
    await openDockAndWaitReady(page);
    await expect(page.getByText(/offline rules, no LLM/).first()).toBeVisible({ timeout: 45_000 }); // after session.ready

    // 1. typed fault report -> proposal
    await say(page, 'CNC Milling Centre A is vibrating, spindle noise during roughing');
    await expect(page.getByText(/vibration reported/i).first()).toBeVisible({ timeout: 60_000 });
    // tool calls are listed on the dock's "Agent activity" tab; then back to the conversation for typed input
    await page.getByRole('tab', { name: /Agent activity/ }).click();
    await expect(page.getByText('agent.create_maintenance_proposal').first()).toBeVisible();
    await page.getByRole('tab', { name: /Conversation/ }).click();
    const orders = await list(request, op);
    expect(orders).toHaveLength(1);
    expect(orders[0].status).toBe('AWAITING_WORKER_CONFIRMATION');
    expect(orders[0].workOrderNumber ?? null).toBeNull(); // no work-order number before backend commit

    // 2. the worker confirms with a typed affirmative utterance
    await say(page, 'yes, submit it');
    await expect.poll(async () => (await list(request, op))[0].status, { timeout: 60_000 }).not.toBe('AWAITING_WORKER_CONFIRMATION');
    const confirmed = (await list(request, op))[0];
    expect(['PENDING_SUPERVISOR_APPROVAL', 'CREATED', 'APPROVED']).toContain(confirmed.status);

    // 3. repeat report in a fresh browser context + voice session is refused: still exactly one active request
    await page.close(); // it is parked on the heavy 3D view after the guided navigation
    const ctx3 = await browser.newContext();
    const p3 = await ctx3.newPage();
    await signIn(p3, 'operator.ravi', '/maintenance');
    await openDockAndWaitReady(p3);
    await say(p3, 'CNC Milling Centre A is vibrating again');
    await expect(p3.getByText(/already (has )?an open request|did not create a second one/i).first()).toBeVisible({ timeout: 60_000 });
    expect(await list(request, op)).toHaveLength(1);
    await p3.close();
    await ctx3.close();

    // 4. approval path: the operator cannot approve; a supervisor can. The number exists only after commit.
    if (confirmed.status === 'PENDING_SUPERVISOR_APPROVAL') {
      const denied = await request.post(`${API}/api/work-orders/${confirmed.id}/approve`, { headers: { Authorization: `Bearer ${op}` }, data: {} });
      expect(denied.status()).toBe(403);
      const ok = await request.post(`${API}/api/work-orders/${confirmed.id}/approve`, { headers: { Authorization: `Bearer ${sup}` }, data: {} });
      expect(ok.ok()).toBeTruthy();
    }
    await expect.poll(async () => (await list(request, op))[0].workOrderNumber ?? '', { timeout: 30_000 }).toMatch(/\w+-\d+/);
    const number = (await list(request, op))[0].workOrderNumber as string;

    // 5. the maintenance list shows it (fresh context: the previous page is parked on the heavy 3D view)
    const ctx0 = await browser.newContext();
    const p0 = await ctx0.newPage();
    await signIn(p0, 'operator.ravi', '/maintenance');
    await expect(p0.getByText(number).first()).toBeVisible({ timeout: 30_000 });
    await ctx0.close();

    // 6. a supervisor in a separate browser context sees the same work order
    const ctx = await browser.newContext();
    const sp = await ctx.newPage();
    await signIn(sp, 'supervisor.meera', '/maintenance');
    await expect(sp.getByText(number).first()).toBeVisible({ timeout: 30_000 });
    await ctx.close();
  });

  test('unknown machine creates nothing', async ({ page, request }) => {
    const op = await apiToken(request, 'operator.ravi');
    await signIn(page, 'operator.ravi', '/maintenance');
    await openDockAndWaitReady(page);
    await say(page, 'The flux capacitor machine is making noise');
    await expect(page.getByText(/ASSISTANT/i).first()).toBeVisible({ timeout: 60_000 });
    const r = await request.get(`${API}/api/work-orders`, { headers: { Authorization: `Bearer ${op}` } });
    expect(await r.json()).toHaveLength(0);
  });

  test('every API response carries a request id (correlation)', async ({ request }) => {
    const r = await request.get(`${API}/api/health`, { headers: { 'X-Request-Id': 'e2e-trace-0001' } });
    expect(r.headers()['x-request-id']).toBe('e2e-trace-0001');
  });
});
