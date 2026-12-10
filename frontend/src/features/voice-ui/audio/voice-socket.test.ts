/** UNIT tests for the voice-socket worker (evaluated from the shipped source string) and its main-thread shim. */
import { describe, expect, it, vi } from 'vitest';
import { isAudioReceived, VOICE_SOCKET_WORKER_SOURCE, VoiceSocket } from './voice-socket.worker';

class FakeWs {
  static last: FakeWs | null = null;
  readyState = 0;
  binaryType = 'blob';
  sent: unknown[] = [];
  closed: unknown[] | null = null;
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number; reason: string; wasClean: boolean }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(public url: string) {
    FakeWs.last = this;
  }
  send(d: unknown) {
    this.sent.push(d);
  }
  close(...a: unknown[]) {
    this.closed = a;
  }
}

function loadWorker() {
  const log: string[] = [];
  const self = { postMessage: vi.fn((m: { ev: string }) => log.push(`main:${m.ev}`)), onmessage: null as ((e: { data: unknown }) => void) | null };
  new Function('self', 'WebSocket', VOICE_SOCKET_WORKER_SOURCE)(self, FakeWs);
  const port = {
    postMessage: vi.fn((m: unknown) => log.push(`port:${m instanceof ArrayBuffer ? 'bytes' : (m as { type: string }).type}`)),
    close: vi.fn(),
  };
  return { self, port, log, cmd: (data: unknown) => self.onmessage!({ data }) };
}

describe('voice socket worker', () => {
  it('sends binary audio straight to the playback port and only a marker to the main thread', () => {
    const { self, port, cmd } = loadWorker();
    cmd({ cmd: 'open', url: 'ws://x/ws/voice', audioPort: port });
    const ws = FakeWs.last!;
    expect(ws.binaryType).toBe('arraybuffer');
    const buf = new ArrayBuffer(7680);
    ws.onmessage!({ data: buf });
    expect(port.postMessage).toHaveBeenCalledWith(buf, [buf]);
    expect(self.postMessage).toHaveBeenCalledWith(expect.objectContaining({ ev: 'audio', bytes: 7680, at: expect.any(Number) }), []);
  });

  it('flushes the worklet on `interrupted` before the main thread sees the message', () => {
    const { port, log, cmd } = loadWorker();
    cmd({ cmd: 'open', url: 'ws://x', audioPort: port });
    const ws = FakeWs.last!;
    ws.onmessage!({ data: new ArrayBuffer(4) });
    ws.onmessage!({ data: '{"type": "interrupted", "turnId": "t1"}' }); // Python json.dumps spacing
    ws.onmessage!({ data: '{"type":"transcript","text":"interrupted"}' }); // not an interrupt
    expect(log).toEqual(['port:bytes', 'main:audio', 'port:flush', 'main:message', 'main:message']);
  });

  it('forwards binary to the main thread when there is no audio port (fallback)', () => {
    const { self, cmd } = loadWorker();
    cmd({ cmd: 'open', url: 'ws://x', audioPort: null });
    const buf = new ArrayBuffer(8);
    FakeWs.last!.onmessage!({ data: buf });
    expect(self.postMessage).toHaveBeenCalledWith(expect.objectContaining({ ev: 'message', data: buf }), [buf]);
  });

  it('relays sends only while open; close stops audio routing at once', () => {
    const { self, port, cmd } = loadWorker();
    cmd({ cmd: 'open', url: 'ws://x', audioPort: port });
    const ws = FakeWs.last!;
    cmd({ cmd: 'send', data: 'early' });
    ws.readyState = 1;
    ws.onopen!();
    expect(self.postMessage).toHaveBeenCalledWith({ ev: 'open' }, []);
    cmd({ cmd: 'send', data: '{"type":"session.start"}' });
    expect(ws.sent).toEqual(['{"type":"session.start"}']);
    cmd({ cmd: 'close', code: 1000 });
    expect(port.close).toHaveBeenCalled();
    expect(ws.closed).toEqual([1000, undefined]);
    ws.onmessage!({ data: new ArrayBuffer(4) }); // late frame after close: not played
    expect(port.postMessage).not.toHaveBeenCalled();
  });
});

describe('VoiceSocket (main-thread side)', () => {
  function fakeWorker() {
    return { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null as ((e: { data: unknown }) => void) | null, onerror: null };
  }

  it('mirrors WebSocket state and events, and turns routed audio into markers', () => {
    const w = fakeWorker();
    const port = new MessageChannel().port2;
    const s = new VoiceSocket('ws://x', port, w as unknown as Worker);
    expect(w.postMessage).toHaveBeenCalledWith({ cmd: 'open', url: 'ws://x', audioPort: port }, [port]);
    expect(s.audioRouted).toBe(true);
    expect(s.readyState).toBe(0);
    const events: unknown[] = [];
    s.onopen = () => events.push('open');
    s.onmessage = (e) => events.push(e.data);
    s.onclose = (e) => events.push(`close:${e.code}`);
    s.send('dropped while connecting');
    w.onmessage!({ data: { ev: 'open' } });
    expect(s.readyState).toBe(1);
    const mic = new ArrayBuffer(640);
    s.send(mic);
    expect(w.postMessage).toHaveBeenLastCalledWith({ cmd: 'send', data: mic }, [mic]);
    w.onmessage!({ data: { ev: 'message', data: '{"type":"state"}' } });
    w.onmessage!({ data: { ev: 'audio', bytes: 7680, at: 123 } });
    s.close(1000);
    expect(s.readyState).toBe(2);
    w.onmessage!({ data: { ev: 'close', code: 1000, reason: '', wasClean: true } });
    expect(s.readyState).toBe(3);
    expect(w.terminate).toHaveBeenCalled();
    expect(events[0]).toBe('open');
    expect(events[1]).toBe('{"type":"state"}');
    expect(isAudioReceived(events[2])).toBe(true);
    expect(events[2]).toEqual({ kind: 'audio-routed', bytes: 7680, at: 123 });
    expect(events[3]).toBe('close:1000');
    expect(w.postMessage).not.toHaveBeenCalledWith({ cmd: 'send', data: 'dropped while connecting' });
    port.close();
  });
});
