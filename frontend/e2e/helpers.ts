import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const API = `http://127.0.0.1:${process.env.E2E_BACKEND_PORT ?? 8136}`;

export type DemoUser = 'operator.ravi' | 'technician.anita' | 'supervisor.meera' | 'manager.arjun' | 'admin.vikram';
export const DISPLAY: Record<DemoUser, RegExp> = {
  'operator.ravi': /Ravi Kumar/, 'technician.anita': /Anita Rao/, 'supervisor.meera': /Meera Iyer/,
  'manager.arjun': /Arjun Shetty/, 'admin.vikram': /Vikram Nair/,
};

export async function apiToken(request: APIRequestContext, user: DemoUser): Promise<string> {
  const r = await request.post(`${API}/api/auth/demo-login`, { data: { username: user } });
  expect(r.ok(), `demo-login ${user}`).toBeTruthy();
  return (await r.json()).accessToken as string;
}

export async function resetDemo(request: APIRequestContext): Promise<void> {
  const t = await apiToken(request, 'supervisor.meera');
  const r = await request.post(`${API}/api/demo/reset`, { headers: { Authorization: `Bearer ${t}` }, data: {} });
  expect(r.ok(), 'demo reset').toBeTruthy();
}

/** Opens `path` and signs in with the one-click demo role button. Sign-in is a React state, so a fresh page load is needed per role. */
export async function signIn(page: Page, user: DemoUser, path = '/maintenance'): Promise<void> {
  await page.goto(path);
  await page.getByRole('button', { name: DISPLAY[user] }).click();
  await expect(page.getByRole('navigation').or(page.locator('header')).first()).toBeVisible();
}
