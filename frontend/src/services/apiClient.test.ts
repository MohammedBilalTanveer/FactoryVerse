import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, parseErrorResponse, resetIdempotencyKeys, setFetchImpl, setStoredToken } from './apiClient';
import { jsonResponse } from '@/test/fixtures';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function headersOf(call: unknown[]): Record<string, string> {
  return ((call[1] as RequestInit).headers ?? {}) as Record<string, string>;
}

describe('apiClient', () => {
  beforeEach(() => {
    resetIdempotencyKeys();
    setStoredToken(null);
  });
  afterEach(() => setFetchImpl(null));

  it('parses the error envelope into a typed ApiError', async () => {
    const res = jsonResponse(
      { error: { code: 'WORK_ORDER_INVALID_TRANSITION', message: 'MR-000012 is CANCELLED', details: { currentStatus: 'CANCELLED' }, requestId: 'req-1' } },
      409,
    );
    const err = await parseErrorResponse(res);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(409);
    expect(err.code).toBe('WORK_ORDER_INVALID_TRANSITION');
    expect(err.message).toBe('MR-000012 is CANCELLED');
    expect(err.details).toEqual({ currentStatus: 'CANCELLED' });
    expect(err.requestId).toBe('req-1');
    expect(err.retryable).toBe(false);
  });

  it('falls back to a generic code for non-envelope bodies', async () => {
    const err = await parseErrorResponse(new Response('Bad gateway', { status: 502, headers: { 'X-Request-Id': 'abc' } }));
    expect(err.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(err.requestId).toBe('abc');
    expect(err.retryable).toBe(true);
  });

  it('throws ApiError from requests and maps network failures to NETWORK_ERROR', async () => {
    setFetchImpl(vi.fn().mockResolvedValueOnce(jsonResponse({ error: { code: 'FORBIDDEN', message: 'Role not allowed' } }, 403)) as never);
    await expect(api.get('/api/approvals/pending')).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN', isForbidden: true });

    setFetchImpl(vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')) as never);
    await expect(api.get('/api/assets')).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });

  it('sends the bearer token from localStorage', async () => {
    setStoredToken('tok-123');
    const f = vi.fn().mockResolvedValue(jsonResponse([]));
    setFetchImpl(f as never);
    await api.get('/api/assets', { query: 'mill', zoneId: undefined });
    expect(f.mock.calls[0][0]).toBe('/api/assets?query=mill');
    expect(headersOf(f.mock.calls[0]).Authorization).toBe('Bearer tok-123');
    expect(headersOf(f.mock.calls[0])['Idempotency-Key']).toBeUndefined();
  });

  it('adds an Idempotency-Key to state-changing POSTs and reuses it when the same action is retried', async () => {
    const f = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'DB busy' } }, 503))
      .mockResolvedValueOnce(jsonResponse({ id: 'wo-1' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'wo-1' }));
    setFetchImpl(f as never);
    const body = { confirmationToken: 't', expectedAssetId: 'CNC-A01', method: 'UI_BUTTON' };

    await expect(api.post('/api/work-orders/wo-1/confirm', body)).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    await expect(api.post('/api/work-orders/wo-1/confirm', { ...body })).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    await api.post('/api/work-orders/wo-1/confirm', body);
    // A new, separate action after success gets a fresh key.
    await api.post('/api/work-orders/wo-1/confirm', body);

    const keys = f.mock.calls.map((c) => headersOf(c)['Idempotency-Key']);
    expect(keys[0]).toMatch(UUID_RE);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[3]).toMatch(UUID_RE);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it('uses different keys for different actions and drops the key after a definitive 4xx', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'VALIDATION_ERROR', message: 'reason too short' } }, 400))
      .mockResolvedValueOnce(jsonResponse({ id: 'wo-1' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'wo-2' }));
    setFetchImpl(f as never);
    await expect(api.post('/api/work-orders/wo-1/reject', { reason: 'no' })).rejects.toBeInstanceOf(ApiError);
    await api.post('/api/work-orders/wo-1/reject', { reason: 'no' });
    await api.post('/api/work-orders/wo-2/reject', { reason: 'no' });
    const keys = f.mock.calls.map((c) => headersOf(c)['Idempotency-Key']);
    expect(new Set(keys).size).toBe(3);
  });
});
