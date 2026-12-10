/**
 * The /ws/voice WebSocket, run inside a dedicated Web Worker so assistant audio never waits for
 * the main thread.
 *
 * Previously the socket lived on the main thread: every audio chunk waited for `onmessage`, i.e.
 * for the 3D render loop / React to yield. A stall longer than the playback buffer (iGPU hitches,
 * shader compiles, transcript re-renders) starved playback mid-word. Now:
 *
 *   server ──ws──▶ worker ──MessagePort──▶ playback AudioWorklet      (audio: no main thread)
 *                    │  └─ on `interrupted`: flush the worklet first   (barge-in: no main thread)
 *                    └──▶ main thread: JSON messages + tiny "audio received" markers
 *   main thread ──▶ worker ──ws──▶ server                              (mic frames, JSON)
 *
 * `VoiceSocket` mimics the WebSocket surface `useVoiceSession` uses (readyState, send, close,
 * onopen/onmessage/onclose). Binary audio reaches `onmessage` only as an `AudioReceived` marker
 * (byte count + worker receive time) for latency bookkeeping. Without Worker support, or without an
 * audio port, it falls back to a plain main-thread WebSocket (`audioRouted === false`).
 *
 * The worker source is a string loaded through a Blob URL, like the worklets; the unit tests
 * evaluate the same string.
 */

export const VOICE_SOCKET_WORKER_SOURCE = `
'use strict';
var ws = null;
var audioPort = null;
var INTERRUPTED = /"type"\\s*:\\s*"interrupted"/;

function post(msg, transfer) {
  self.postMessage(msg, transfer || []);
}

self.onmessage = function (ev) {
  var m = ev.data;
  if (!m) return;
  if (m.cmd === 'open') {
    audioPort = m.audioPort || null;
    try {
      ws = new WebSocket(m.url);
    } catch (e) {
      post({ ev: 'error' });
      post({ ev: 'close', code: 1006, reason: String(e && e.message || e), wasClean: false });
      return;
    }
    ws.binaryType = 'arraybuffer';
    ws.onopen = function () { post({ ev: 'open' }); };
    ws.onerror = function () { post({ ev: 'error' }); };
    ws.onclose = function (e) {
      post({ ev: 'close', code: e.code, reason: e.reason, wasClean: e.wasClean });
      if (audioPort) audioPort.close();
      audioPort = null;
      ws = null;
    };
    ws.onmessage = function (e) {
      var d = e.data;
      if (typeof d === 'string') {
        // Barge-in: stop the audio right here, before the main thread even sees the message.
        if (audioPort && INTERRUPTED.test(d)) audioPort.postMessage({ type: 'flush' });
        post({ ev: 'message', data: d });
        return;
      }
      var at = Date.now();
      var n = d.byteLength;
      if (audioPort) {
        audioPort.postMessage(d, [d]);
        post({ ev: 'audio', bytes: n, at: at });
      } else {
        post({ ev: 'message', data: d, at: at }, [d]);
      }
    };
  } else if (m.cmd === 'send') {
    if (ws && ws.readyState === 1) ws.send(m.data);
  } else if (m.cmd === 'close') {
    // Stop routing audio at once: frames still in flight must not play after the session ends.
    if (audioPort) audioPort.close();
    audioPort = null;
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) ws.close(m.code, m.reason);
  }
};
`;

/** What `onmessage` receives for a binary frame that went straight to the playback worklet. */
export interface AudioReceived {
  kind: 'audio-routed';
  bytes: number;
  /** Worker receive time (Date.now() clock), unaffected by main-thread delays. */
  at: number;
}

export function isAudioReceived(data: unknown): data is AudioReceived {
  return typeof data === 'object' && data !== null && (data as { kind?: unknown }).kind === 'audio-routed';
}

type WorkerEvent =
  | { ev: 'open' }
  | { ev: 'error' }
  | { ev: 'close'; code: number; reason: string; wasClean: boolean }
  | { ev: 'message'; data: string | ArrayBuffer; at?: number }
  | { ev: 'audio'; bytes: number; at: number };

/** The WebSocket surface used by useVoiceSession. Native WebSocket satisfies it too. */
export interface VoiceSocketLike {
  readonly readyState: number;
  binaryType: BinaryType;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
}

let cachedUrl: string | null = null;
function workerUrl(): string {
  if (!cachedUrl) cachedUrl = URL.createObjectURL(new Blob([VOICE_SOCKET_WORKER_SOURCE], { type: 'application/javascript' }));
  return cachedUrl;
}

export class VoiceSocket implements VoiceSocketLike {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState = VoiceSocket.CONNECTING;
  binaryType: BinaryType = 'arraybuffer';
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  /** True: binary audio goes worker → worklet; onmessage only gets `AudioReceived` markers. */
  readonly audioRouted: boolean;
  private worker: Worker;

  constructor(url: string, audioPort: MessagePort | null, worker?: Worker) {
    this.worker = worker ?? new Worker(workerUrl());
    this.audioRouted = audioPort !== null;
    this.worker.onmessage = (e: MessageEvent<WorkerEvent>) => this.onWorkerEvent(e.data);
    this.worker.onerror = () => this.onWorkerEvent({ ev: 'close', code: 1006, reason: 'voice socket worker failed', wasClean: false });
    this.worker.postMessage({ cmd: 'open', url, audioPort }, audioPort ? [audioPort] : []);
  }

  private onWorkerEvent(e: WorkerEvent): void {
    if (this.readyState === VoiceSocket.CLOSED) return;
    if (e.ev === 'open') {
      this.readyState = VoiceSocket.OPEN;
      this.onopen?.(new Event('open'));
    } else if (e.ev === 'error') {
      this.onerror?.(new Event('error'));
    } else if (e.ev === 'close') {
      this.readyState = VoiceSocket.CLOSED;
      this.worker.terminate();
      this.onclose?.(new CloseEvent('close', { code: e.code, reason: e.reason, wasClean: e.wasClean }));
    } else if (e.ev === 'message') {
      this.onmessage?.(new MessageEvent('message', { data: e.data }));
    } else if (e.ev === 'audio') {
      const data: AudioReceived = { kind: 'audio-routed', bytes: e.bytes, at: e.at };
      this.onmessage?.(new MessageEvent('message', { data }));
    }
  }

  send(data: string | ArrayBuffer): void {
    if (this.readyState !== VoiceSocket.OPEN) return;
    if (data instanceof ArrayBuffer) this.worker.postMessage({ cmd: 'send', data }, [data]);
    else this.worker.postMessage({ cmd: 'send', data });
  }

  close(code?: number, reason?: string): void {
    if (this.readyState === VoiceSocket.CLOSING || this.readyState === VoiceSocket.CLOSED) return;
    this.readyState = VoiceSocket.CLOSING;
    this.worker.postMessage({ cmd: 'close', code, reason });
  }
}

/**
 * Open /ws/voice. With Worker support the socket runs in a worker, and audio goes straight to
 * `audioPort` (the playback worklet) when one is given. Otherwise it is a native WebSocket.
 */
export function openVoiceSocket(url: string, audioPort: MessagePort | null): VoiceSocketLike & { audioRouted: boolean } {
  if (typeof Worker !== 'undefined') {
    try {
      return new VoiceSocket(url, audioPort);
    } catch {
      /* fall back below */
    }
  }
  audioPort?.close();
  const ws = new WebSocket(url) as WebSocket & { audioRouted: boolean };
  ws.binaryType = 'arraybuffer';
  ws.audioRouted = false;
  return ws;
}
