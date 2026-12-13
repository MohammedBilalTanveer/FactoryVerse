/** UNIT tests for the voice client's lifecycle: one socket, one audio source and one microphone at a time. */
import { act, cleanup, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoiceSessionOptions } from '../../../types/voice';
import { MicCapture } from './capture';
import { PcmPlayer } from './playback';
import { useVoiceSession } from './useVoiceSession';

class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = 0;
  binaryType = '';
  sent: string[] = [];
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: unknown) {
    if (typeof d === 'string') this.sent.push(d);
  }
  close() {
    this.readyState = 2;
  }
  accept() {
    this.readyState = 1;
    this.onopen?.({});
  }
  ready() {
    this.onmessage?.({ data: JSON.stringify({ type: 'session.ready', sessionId: 's1', mode: 'GEMINI_LIVE', outputSampleRate: 24000 }) });
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  types() {
    return this.sent.map((s) => (JSON.parse(s) as { type: string }).type);
  }
}

const OPTS = {
  language: 'auto',
  micMode: 'push_to_talk',
  context: { selectedAssetId: null, currentZoneId: null, viewMode: 'overview' },
} as unknown as VoiceSessionOptions;
const last = () => FakeSocket.all[FakeSocket.all.length - 1];

async function startReady() {
  const hook = renderHook(() => useVoiceSession());
  await act(async () => void (await hook.result.current.start(OPTS)));
  act(() => {
    last().accept();
    last().ready();
  });
  return hook;
}

beforeEach(() => {
  FakeSocket.all = [];
  localStorage.setItem('fv.accessToken', 'jwt-value');
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('Worker', undefined); // main-thread fallback: same hook logic, observable socket
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(), enumerateDevices: async () => [] } });
  vi.spyOn(PcmPlayer.prototype, 'resume').mockResolvedValue(undefined);
  vi.spyOn(PcmPlayer.prototype, 'createSourcePort').mockReturnValue(null);
  vi.spyOn(PcmPlayer.prototype, 'enqueue').mockImplementation(() => undefined);
  vi.spyOn(MicCapture.prototype, 'startStreaming').mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup(); // unmount while the browser stubs are still there
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('useVoiceSession lifecycle', () => {
  it('opens one socket per start, also under StrictMode, and authenticates in the first frame', async () => {
    const { result } = renderHook(() => useVoiceSession(), { wrapper: StrictMode });
    expect(FakeSocket.all).toHaveLength(0);
    await act(async () => void (await result.current.start(OPTS)));
    expect(FakeSocket.all).toHaveLength(1);
    act(() => last().accept());
    expect(last().types()).toEqual(['auth', 'session.start']);
    expect(last().url).not.toContain('jwt-value');
    expect(last().url).not.toContain('token');
  });

  it('rapid restarts leave one live socket and ignore the old ones', async () => {
    const { result } = renderHook(() => useVoiceSession());
    for (let i = 0; i < 4; i++) await act(async () => void (await result.current.start(OPTS)));
    expect(FakeSocket.all.filter((s) => s.readyState < 2)).toHaveLength(1);
    const old = FakeSocket.all[0];
    act(() => {
      last().accept();
      last().ready();
    });
    act(() => {
      old.onmessage?.({ data: new ArrayBuffer(8) });
      old.drop();
    });
    expect(PcmPlayer.prototype.enqueue).not.toHaveBeenCalled(); // late audio of an earlier session is not played
    expect(result.current.connection).toBe('connected');
  });

  it('detaches the audio source when a session ends, and does not reconnect', async () => {
    const detach = vi.spyOn(PcmPlayer.prototype, 'detachSource');
    const { result } = await startReady();
    act(() => last().onmessage?.({ data: new ArrayBuffer(8) })); // creates the player
    detach.mockClear();
    act(() => result.current.end());
    expect(detach).toHaveBeenCalledTimes(1);
    act(() => last().drop());
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('keeps backing off while the server accepts and then drops the connection', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useVoiceSession());
    await act(async () => void (await result.current.start(OPTS)));
    for (let i = 0; i < 12; i++) {
      act(() => {
        if (last().readyState === 3) return;
        last().accept();
        last().drop(4429);
        vi.advanceTimersByTime(10_000);
      });
    }
    expect(FakeSocket.all).toHaveLength(7); // the first connection and six retries, then it stops
    expect(result.current.connection).toBe('disconnected');
    expect(result.current.error?.code).toBe('VOICE_DISCONNECTED');
  });

  it('releasing push-to-talk before the microphone is open does not start recording', async () => {
    let opened: (v: boolean) => void = () => undefined;
    vi.spyOn(MicCapture.prototype, 'openMic').mockReturnValue(new Promise((r) => (opened = r)));
    const { result } = await startReady();
    let pending: unknown;
    act(() => {
      pending = result.current.startCapture();
    });
    act(() => result.current.stopCapture());
    await act(async () => {
      opened(true);
      await pending;
    });
    expect(result.current.capturing).toBe(false);
    expect(MicCapture.prototype.startStreaming).not.toHaveBeenCalled();
  });

  it('reports a denied microphone and stays usable for typing', async () => {
    vi.spyOn(MicCapture.prototype, 'openMic').mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const { result } = await startReady();
    await act(async () => void (await result.current.startCapture()));
    expect(result.current.micPermission).toBe('denied');
    expect(result.current.error?.code).toBe('MIC_PERMISSION_DENIED');
    act(() => result.current.sendText('CNC A is vibrating'));
    expect(last().types()).toContain('text.input');
  });
});

describe('MicCapture', () => {
  it('switches the microphone off again when it was closed while the permission prompt was open', async () => {
    const stop = vi.fn();
    const ctx = vi.fn();
    let grant: (s: unknown) => void = () => undefined;
    const asked = new Promise<void>((isAsked) => {
      vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise((r) => { grant = r; isAsked(); }) } });
    });
    vi.stubGlobal('AudioContext', ctx);
    const mic = new MicCapture({ onFrame: vi.fn(), onLevel: vi.fn() });
    const opening = mic.openMic();
    await asked;
    await mic.close();
    grant({ getTracks: () => [{ stop }], getAudioTracks: () => [] });
    expect(await opening).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(ctx).not.toHaveBeenCalled();
    expect(mic.open).toBe(false);
  });
});
