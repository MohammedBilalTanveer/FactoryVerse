import { afterEach, describe, expect, it, vi } from 'vitest';

/** Unsigned JWT-shaped token with the given `exp` (seconds). */
function token(exp: number): string {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${b64({ alg: 'none' })}.${b64({ sub: 'u1', exp })}.sig`;
}

const user = { id: 'u1', username: 'operator', displayName: 'Op', role: 'OPERATOR' };

async function bootStatus() {
  vi.resetModules();
  const { useAuthStore } = await import('../authStore');
  return useAuthStore.getState().status;
}

afterEach(() => localStorage.clear());

describe('auth boot status (optimistic shell)', () => {
  it('is anonymous without a stored token', async () => {
    expect(await bootStatus()).toBe('anonymous');
  });

  it('shows the app at once for an unexpired token with a cached profile', async () => {
    localStorage.setItem('fv.accessToken', token(Date.now() / 1000 + 3600));
    localStorage.setItem('fv.user', JSON.stringify(user));
    expect(await bootStatus()).toBe('authenticated');
  });

  it('waits for /api/auth/me when the token has expired', async () => {
    localStorage.setItem('fv.accessToken', token(Date.now() / 1000 - 60));
    localStorage.setItem('fv.user', JSON.stringify(user));
    expect(await bootStatus()).toBe('checking');
  });

  it('waits for /api/auth/me when no profile is cached', async () => {
    localStorage.setItem('fv.accessToken', token(Date.now() / 1000 + 3600));
    expect(await bootStatus()).toBe('checking');
  });
});
