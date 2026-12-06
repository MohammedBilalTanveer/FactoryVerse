/**
 * Strict allow-list for agent-driven page navigation (`ui.navigate_page`).
 * The agent can only name a page id and whitelisted params; it never supplies a path or URL.
 */
import type { UiPageId } from '@/types/contracts';

const PAGE_PATH: Record<UiPageId, string> = {
  world: '/',
  maintenance: '/maintenance',
  approvals: '/approvals',
  inventory: '/inventory',
  analytics: '/analytics',
  knowledge: '/knowledge',
};

const ALLOWED_PARAMS: Record<UiPageId, Record<string, readonly string[] | 'bool'>> = {
  world: {},
  maintenance: {
    tab: ['work-orders', 'fault-reports'],
    status: ['OPEN', 'LINKED', 'DUPLICATE', 'CANCELLED', 'CLOSED'],
    unresolved: 'bool',
  },
  approvals: {},
  inventory: {},
  analytics: {},
  knowledge: {},
};

/** Returns a safe in-app path, or null when the page id is unknown. Unknown/invalid params are dropped. */
export function resolvePageTarget(page: string, params?: Record<string, unknown>): string | null {
  if (!Object.prototype.hasOwnProperty.call(PAGE_PATH, page)) return null;
  const id = page as UiPageId;
  const allowed = ALLOWED_PARAMS[id];
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (!Object.prototype.hasOwnProperty.call(allowed, k) || typeof v !== 'string') continue;
    const rule = allowed[k];
    if (rule === 'bool' ? v === 'true' : rule.includes(v)) q.set(k, v);
  }
  const qs = q.toString();
  return PAGE_PATH[id] + (qs ? `?${qs}` : '');
}
