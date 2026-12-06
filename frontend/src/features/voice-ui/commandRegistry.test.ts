import { describe, expect, it } from 'vitest';
import { resolvePageTarget } from './commandRegistry';
import { useSummaryStore } from '@/store/summaryStore';

describe('resolvePageTarget (agent navigation allow-list)', () => {
  it('maps known pages and whitelisted params', () => {
    expect(resolvePageTarget('maintenance', { tab: 'fault-reports', unresolved: 'true' })).toBe('/maintenance?tab=fault-reports&unresolved=true');
    expect(resolvePageTarget('approvals')).toBe('/approvals');
  });
  it('rejects unknown pages and URL-like values', () => {
    expect(resolvePageTarget('https://evil.example')).toBeNull();
    expect(resolvePageTarget('../admin')).toBeNull();
    expect(resolvePageTarget('__proto__')).toBeNull();
  });
  it('drops unknown or invalid params', () => {
    expect(resolvePageTarget('maintenance', { tab: 'secrets', status: 'DROP TABLE', redirect: 'http://x', unresolved: 'false' })).toBe('/maintenance');
    expect(resolvePageTarget('world', { tab: 'fault-reports' })).toBe('/');
  });
});

describe('summary store', () => {
  it('keeps the topic for follow-ups and clears on reset', () => {
    useSummaryStore.getState().show({
      id: 'x', title: 't', headline: 'h', counts: [], items: [], source: 's', generatedAt: new Date().toISOString(), simulated: false, page: 'maintenance', params: { tab: 'fault-reports' },
    });
    expect(useSummaryStore.getState().lastTopic?.page).toBe('maintenance');
    useSummaryStore.getState().reset();
    expect(useSummaryStore.getState().summary).toBeNull();
    expect(useSummaryStore.getState().lastTopic).toBeNull();
  });
});
