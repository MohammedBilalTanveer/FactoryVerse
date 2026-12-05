/**
 * Fetch wrapper for the FactoryVerse REST API (docs/API_CONTRACTS.md §0).
 * - Base URL: VITE_API_BASE_URL, or same origin (Vite proxies /api in dev).
 * - Bearer token from localStorage['fv.accessToken'] (shared with the voice client).
 * - Non-2xx bodies are parsed from the error envelope into a typed ApiError.
 * - Every state-changing request carries an Idempotency-Key. A failed attempt that never got a
 *   definitive answer (network error / 5xx) keeps its key, so retrying the *same* action
 *   (same method + path + body) reuses it and the backend replays instead of acting twice.
 */
import type { ApiErrorBody } from '@/types/contracts';
import { uuid } from '@/utils/uuid';

export const TOKEN_STORAGE_KEY = 'fv.accessToken';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;
  readonly requestId: string | undefined;

  constructor(init: { status: number; code: string; message: string; details?: Record<string, unknown>; requestId?: string }) {
    super(init.message);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.requestId = init.requestId;
  }

  get isNetwork(): boolean {
    return this.status === 0;
  }
  get isForbidden(): boolean {
    return this.status === 403;
  }
  get isUnauthenticated(): boolean {
    return this.status === 401;
  }
  /** True when retrying the identical request may succeed. */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

function isEnvelope(v: unknown): v is ApiErrorBody {
  if (!v || typeof v !== 'object') return false;
  const err = (v as { error?: unknown }).error;
  return !!err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string';
}

/** Parse a non-2xx response into an ApiError (envelope if present, generic otherwise). */
export async function parseErrorResponse(res: Response): Promise<ApiError> {
  const requestIdHeader = res.headers.get('X-Request-Id') ?? undefined;
  let body: unknown = null;
  let text = '';
  try {
    text = await res.text();
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (isEnvelope(body)) {
    return new ApiError({
      status: res.status,
      code: body.error.code,
      message: body.error.message || `Request failed (${res.status})`,
      details: body.error.details,
      requestId: body.error.requestId ?? requestIdHeader,
    });
  }
  // FastAPI default {"detail": ...} or plain text from a proxy.
  let message = `Request failed (${res.status}${res.statusText ? ` ${res.statusText}` : ''})`;
  if (body && typeof body === 'object' && 'detail' in body) {
    const d = (body as { detail: unknown }).detail;
    message = typeof d === 'string' ? d : message;
  }
  const code =
    res.status === 401
      ? 'UNAUTHENTICATED'
      : res.status === 403
        ? 'FORBIDDEN'
        : res.status === 404
          ? 'NOT_FOUND'
          : res.status === 502 || res.status === 503 || res.status === 504
            ? 'UPSTREAM_UNAVAILABLE'
            : `HTTP_${res.status}`;
  return new ApiError({ status: res.status, code, message, requestId: requestIdHeader });
}

// ───────────────────────── configuration ─────────────────────────

function readEnvBase(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return (env?.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
}

let baseUrl = readEnvBase();
let unauthorizedHandler: ((err: ApiError) => void) | null = null;
let fetchImpl: typeof fetch | null = null;

export function setApiBaseUrl(url: string) {
  baseUrl = url.replace(/\/+$/, '');
}
export function getApiBaseUrl(): string {
  return baseUrl;
}
/** Called whenever an authenticated request returns 401 (token expired / revoked). */
export function setUnauthorizedHandler(handler: ((err: ApiError) => void) | null) {
  unauthorizedHandler = handler;
}
/** Test hook. */
export function setFetchImpl(impl: typeof fetch | null) {
  fetchImpl = impl;
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}
export function setStoredToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

// ───────────────────────── idempotency ─────────────────────────

const pendingKeys = new Map<string, string>();

function stableStringify(v: unknown): string {
  if (v === undefined) return '';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

export function actionSignature(method: string, path: string, body: unknown): string {
  return `${method.toUpperCase()} ${path} ${stableStringify(body)}`;
}

/** Visible for tests: forget all in-flight keys. */
export function resetIdempotencyKeys() {
  pendingKeys.clear();
}

// ───────────────────────── request ─────────────────────────

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  /** Explicit key (overrides the automatic per-action key). */
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Skip the Authorization header (public endpoints). */
  anonymous?: boolean;
}

function buildUrl(path: string, query?: Query): string {
  let url = `${baseUrl}${path}`;
  if (query) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue;
      params.set(k, String(v));
    }
    const qs = params.toString();
    if (qs) url += `${url.includes('?') ? '&' : '?'}${qs}`;
  }
  return url;
}

export async function apiRequest<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const upper = method.toUpperCase();
  const stateChanging = upper !== 'GET' && upper !== 'HEAD';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = opts.anonymous ? null : getStoredToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let signature: string | null = null;
  if (stateChanging) {
    signature = actionSignature(upper, path, opts.body);
    let key = opts.idempotencyKey ?? pendingKeys.get(signature);
    if (!key) key = uuid();
    pendingKeys.set(signature, key);
    headers['Idempotency-Key'] = key;
  }

  const doFetch = fetchImpl ?? globalThis.fetch.bind(globalThis);
  let res: Response;
  try {
    res = await doFetch(buildUrl(path, opts.query), {
      method: upper,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') throw e;
    // Keep the idempotency key: the request may or may not have reached the server.
    throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'Cannot reach the FactoryVerse backend.' });
  }

  if (!res.ok) {
    const err = await parseErrorResponse(res);
    // Definitive client errors end the action; 5xx keeps the key for a safe retry.
    if (signature && !err.retryable) pendingKeys.delete(signature);
    if (err.status === 401 && token && unauthorizedHandler) unauthorizedHandler(err);
    throw err;
  }
  if (signature) pendingKeys.delete(signature);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  get: <T>(path: string, query?: Query, opts?: Omit<RequestOptions, 'query' | 'body'>) =>
    apiRequest<T>('GET', path, { ...opts, query }),
  post: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>) =>
    apiRequest<T>('POST', path, { ...opts, body: body ?? {} }),
};

/** Human-readable message for any thrown value. */
export function errorMessage(e: unknown): string {
  if (isApiError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return 'Unexpected error';
}
