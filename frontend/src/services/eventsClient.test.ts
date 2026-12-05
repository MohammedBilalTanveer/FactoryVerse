import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DomainEvent } from '@/types/contracts';
import { FactoryEventsClient, type EventsClientStatus } from './eventsClient';

class FakeSocket {
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  send(s: string) {
    this.sent.push(s);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
}

const evt = (id: string): DomainEvent => ({
  eventId: id,
  type: 'asset.status_changed',
  occurredAt: '2026-12-04T10:00:00Z',
  entityType: 'asset',
  entityId: 'CNC-A01',
  assetId: 'CNC-A01',
  payload: { assetId: 'CNC-A01', status: 'FAULT' },
});

describe('FactoryEventsClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.instances = [];
  });
  afterEach(() => vi.useRealTimers());

  it('uses a fresh single-use ticket per connect and falls back to the token when none is issued', async () => {
    const tickets = ['t1', null];
    const getTicket = vi.fn(() => Promise.resolve(tickets.shift() ?? null));
    const client = new FactoryEventsClient({
      url: (t) => `ws://test/ws/factory-events?token=${t}`,
      getTicket,
      ticketUrl: (t) => `ws://test/ws/factory-events?ticket=${t}`,
      getToken: () => 'tok',
      fetchSince: vi.fn().mockResolvedValue([]),
      onEvent: vi.fn(),
      onResync: vi.fn(),
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    });
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.instances[0].url).toBe('ws://test/ws/factory-events?ticket=t1');
    FakeSocket.instances[0].close();
    await vi.advanceTimersByTimeAsync(2000);
    expect(getTicket).toHaveBeenCalledTimes(2);
    expect(FakeSocket.instances[1].url).toBe('ws://test/ws/factory-events?token=tok');
    client.stop();
  });

  it('connects with the token, goes live on hello, dedupes, catches up after reconnect', async () => {
    const received: string[] = [];
    const statuses: EventsClientStatus['state'][] = [];
    const fetchSince = vi.fn().mockResolvedValue([evt('e2'), evt('e3')]);
    const client = new FactoryEventsClient({
      url: (t) => `ws://test/ws/factory-events?token=${t}`,
      getToken: () => 'tok',
      fetchSince,
      onEvent: (e) => received.push(e.eventId),
      onResync: vi.fn(),
      onStatus: (s) => statuses.push(s.state),
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    });
    client.start();
    const ws1 = FakeSocket.instances[0];
    expect(ws1.url).toBe('ws://test/ws/factory-events?token=tok');
    ws1.open();
    ws1.receive({ type: 'hello', lastEventId: 'e0' });
    await vi.runOnlyPendingTimersAsync();
    expect(client.getStatus().state).toBe('live');

    ws1.receive(evt('e1'));
    ws1.receive(evt('e1')); // duplicate
    expect(received).toEqual(['e1']);

    ws1.close();
    expect(['reconnecting', 'stale']).toContain(client.getStatus().state);
    await vi.advanceTimersByTimeAsync(2000);
    const ws2 = FakeSocket.instances[1];
    expect(ws2).toBeDefined();
    ws2.open();
    ws2.receive({ type: 'hello', lastEventId: 'e3' });
    await vi.waitFor(() => expect(client.getStatus().state).toBe('live'));
    expect(fetchSince).toHaveBeenCalledWith('e1');
    expect(received).toEqual(['e1', 'e2', 'e3']);
    client.stop();
    expect(statuses).toContain('connecting');
  });
});
