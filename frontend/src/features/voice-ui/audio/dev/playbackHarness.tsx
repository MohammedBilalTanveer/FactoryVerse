/**
 * DEV ONLY harness: http://localhost:5181/voice-playback-dev.html
 *
 * Renders the 3D scene (multi-floor fixture) and replays assistant audio chunks on the main thread
 * with their original arrival timing, the way WebSocket messages arrive, through either
 *   - the shipped PcmPlayer (AudioWorklet jitter buffer), or
 *   - a copy of the previous main-thread AudioBufferSourceNode scheduler ("legacy"),
 * and reports underruns / total gap time. Optional extra main-thread work per frame simulates a
 * slower GPU; optional periodic stalls (`?stallMs=250&stallEveryMs=2000`) simulate the long hitches
 * (shader compiles, big React renders) seen on the iGPU.
 *
 * Source: `?src=<url of rx_audio.json>` (a recorded take: [{ t, b64 }]); dev server example:
 *   /voice-playback-dev.html?src=/@fs/C:/…/video-production/raw/<take>/rx_audio.json
 * Without `src`, a synthetic 160 ms-chunk real-time stream (tone bursts) is used.
 *
 * With `?ws=ws://localhost:8765` the audio instead comes over a real WebSocket from a replay server
 * (sends the take with original timing after any text message, then {"type":"replay.done"}):
 *   - legacy / worklet: native WebSocket on the main thread (old socket placement);
 *   - worker: the shipped path, openVoiceSocket() in a Web Worker → playback worklet directly.
 */
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../../index.css';
import { FactoryWorld } from '@/features/spatial';
import { multiFloorAssets, multiFloorLayout } from '@/test/fixtures.multifloor';
import type { CameraMode, PerformanceSample } from '@/types/spatial';
import { OUTPUT_SAMPLE_RATE, pcm16ToFloat } from '../pcm';
import { PcmPlayer } from '../playback';
import { isAudioReceived, openVoiceSocket } from '../voice-socket.worker';

interface Chunk {
  atMs: number;
  bytes: ArrayBuffer;
}

type Kind = 'worklet' | 'legacy' | 'worker';

interface RunResult {
  player: Kind;
  chunks: number;
  audioMs: number;
  underruns: number;
  gapMs: number;
  prerollMs: number;
  fps: number;
  jankMs: number;
  stallMs: number;
  /** Worst delivery lateness of a chunk vs. its recorded arrival time, where the player received it. */
  maxLateMs: number;
}

const params = new URLSearchParams(location.search);
const STALL_MS = Number(params.get('stallMs') ?? 0);
const STALL_EVERY_MS = Number(params.get('stallEveryMs') ?? 2000);
const WS_URL = params.get('ws');

function b64ToBuf(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer;
}

/** Recorded take → chunks with arrival offsets; silences between turns are shortened to 2 s. */
async function loadRecorded(url: string): Promise<Chunk[]> {
  const raw = (await (await fetch(url)).json()) as { t: number; b64: string }[];
  const out: Chunk[] = [];
  let clock = 0;
  for (let i = 0; i < raw.length; i++) {
    if (i > 0) clock += Math.min(raw[i].t - raw[i - 1].t, 2000);
    out.push({ atMs: clock, bytes: b64ToBuf(raw[i].b64) });
  }
  return out;
}

/** 20 s of 160 ms chunks at real time; content is a gliding tone so gaps are easy to hear. */
function synthetic(): Chunk[] {
  const chunkSamples = 3840;
  const out: Chunk[] = [];
  let phase = 0;
  for (let c = 0; c < 125; c++) {
    const buf = new ArrayBuffer(chunkSamples * 2);
    const v = new DataView(buf);
    for (let i = 0; i < chunkSamples; i++) {
      const n = c * chunkSamples + i;
      const f = 220 + 110 * Math.sin((2 * Math.PI * n) / (OUTPUT_SAMPLE_RATE * 3));
      phase += (2 * Math.PI * f) / OUTPUT_SAMPLE_RATE;
      v.setInt16(i * 2, Math.round(0.3 * 32767 * Math.sin(phase)), true);
    }
    out.push({ atMs: c * 160, bytes: buf });
  }
  return out;
}

/** The previous implementation (main-thread scheduling, 80 ms jitter), instrumented. */
class LegacyPlayer {
  ctx = new AudioContext({ latencyHint: 'interactive' });
  nextFree = 0;
  underruns = 0;
  gapMs = 0;
  enqueue(bytes: ArrayBuffer) {
    const ctx = this.ctx;
    const samples = pcm16ToFloat(bytes);
    if (!samples.length) return;
    const buffer = ctx.createBuffer(1, samples.length, OUTPUT_SAMPLE_RATE);
    buffer.getChannelData(0).set(samples);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const now = ctx.currentTime;
    let start: number;
    if (this.nextFree > now) start = this.nextFree;
    else {
      start = now + 0.08;
      // a gap inside a stream (the previous chunk ended less than 1 s ago) is an underrun
      if (this.nextFree > 0 && now - this.nextFree < 1) {
        this.underruns += 1;
        this.gapMs += (start - this.nextFree) * 1000;
      }
    }
    src.start(start);
    this.nextFree = start + buffer.duration;
  }
  async close() {
    await this.ctx.close();
  }
}

function Harness() {
  const [assets] = useState(() => multiFloorAssets());
  const [layout] = useState(() => multiFloorLayout(assets));
  const [mode, setMode] = useState<CameraMode>('overview');
  const [selected, setSelected] = useState<string | null>(null);
  const [perf, setPerf] = useState<PerformanceSample | null>(null);
  const [jankMs, setJankMs] = useState(0);
  const [status, setStatus] = useState('idle');
  const [results, setResults] = useState<RunResult[]>([]);
  const chunksRef = useRef<Chunk[] | null>(null);
  const jankRef = useRef(0);
  jankRef.current = jankMs;
  const fpsRef = useRef({ frames: 0, since: performance.now(), fps: 0 });

  // Optional extra main-thread work every frame (simulates a slower GPU / heavier React work).
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const f = fpsRef.current;
      f.frames++;
      const now = performance.now();
      if (now - f.since > 1000) {
        f.fps = (f.frames * 1000) / (now - f.since);
        f.frames = 0;
        f.since = now;
      }
      const until = now + jankRef.current;
      while (performance.now() < until) {
        /* busy */
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const stall = STALL_MS > 0 ? setInterval(() => {
      const until = performance.now() + STALL_MS;
      while (performance.now() < until) {
        /* busy */
      }
    }, STALL_EVERY_MS) : null;
    return () => {
      cancelAnimationFrame(raf);
      if (stall) clearInterval(stall);
    };
  }, []);

  const loadChunks = async (): Promise<Chunk[]> => {
    if (!chunksRef.current) {
      const src = new URLSearchParams(location.search).get('src');
      chunksRef.current = src ? await loadRecorded(src) : synthetic();
    }
    // fresh copies: buffers are transferred to the worklet
    return chunksRef.current.map((c) => ({ atMs: c.atMs, bytes: c.bytes.slice(0) }));
  };

  const run = async (kind: Kind) => {
    setStatus(`loading ${kind}…`);
    const chunks = await loadChunks();
    const audioMs = chunks.reduce((a, c) => a + c.bytes.byteLength / 2 / (OUTPUT_SAMPLE_RATE / 1000), 0);
    const fpsSamples: number[] = [];
    let enqueue: (b: ArrayBuffer) => void;
    let sourcePort: MessagePort | null = null;
    let finish: () => Promise<Omit<RunResult, 'chunks' | 'audioMs' | 'fps' | 'jankMs' | 'stallMs' | 'maxLateMs' | 'player'>>;
    if (kind === 'worklet' || kind === 'worker') {
      const p = new PcmPlayer({ prerollMs: 160, maxPrerollMs: 400 });
      await p.resume();
      await p.ready();
      enqueue = (b) => p.enqueue(b);
      if (kind === 'worker') sourcePort = p.createSourcePort();
      finish = async () => {
        const r = { underruns: p.stats.underruns, gapMs: p.stats.gapMs, prerollMs: p.stats.prerollMs };
        await p.close();
        return r;
      };
    } else {
      const p = new LegacyPlayer();
      await p.ctx.resume();
      enqueue = (b) => p.enqueue(b);
      finish = async () => {
        const r = { underruns: p.underruns, gapMs: p.gapMs, prerollMs: 80 };
        await p.close();
        return r;
      };
    }
    setStatus(`playing ${kind} (${(audioMs / 1000).toFixed(1)} s of audio, ${chunks.length} chunks)…`);
    const recvAt: number[] = [];
    const fpsTimer = setInterval(() => fpsSamples.push(fpsRef.current.fps), 500);
    if (WS_URL) {
      await new Promise<void>((resolve) => {
        const ws =
          kind === 'worker'
            ? openVoiceSocket(WS_URL, sourcePort)
            : Object.assign(new WebSocket(WS_URL), { binaryType: 'arraybuffer' as BinaryType, audioRouted: false });
        ws.onopen = () => ws.send('go');
        ws.onmessage = (ev: MessageEvent) => {
          if (isAudioReceived(ev.data)) recvAt.push(ev.data.at);
          else if (ev.data instanceof ArrayBuffer) {
            recvAt.push(Date.now());
            enqueue(ev.data);
          }
          else if (typeof ev.data === 'string' && ev.data.includes('replay.done')) {
            ws.close(1000);
            setTimeout(resolve, 2500); // let the tail play out
          }
        };
      });
    } else await new Promise<void>((resolve) => {
      const t0 = performance.now();
      let i = 0;
      // Deliver like WebSocket messages: a main-thread task at (or after) each original arrival time.
      const pump = () => {
        const now = performance.now() - t0;
        while (i < chunks.length && chunks[i].atMs <= now) enqueue(chunks[i++].bytes);
        fpsSamples.push(fpsRef.current.fps);
        if (i < chunks.length) setTimeout(pump, Math.max(0, chunks[i].atMs - (performance.now() - t0)));
        else setTimeout(resolve, 2500); // let the tail play out
      };
      pump();
    });
    clearInterval(fpsTimer);
    let maxLateMs = 0;
    for (let k = 0; k < recvAt.length; k++) maxLateMs = Math.max(maxLateMs, recvAt[k] - recvAt[0] - (chunks[k].atMs - chunks[0].atMs));
    const r = await finish();
    const valid = fpsSamples.filter((f) => f > 0);
    const res: RunResult = {
      player: kind,
      chunks: chunks.length,
      audioMs: Math.round(audioMs),
      ...r,
      gapMs: Math.round(r.gapMs),
      fps: valid.length ? Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 10) / 10 : 0,
      jankMs,
      stallMs: STALL_MS,
      maxLateMs: Math.round(maxLateMs),
    };
    (window as unknown as { __fvPlaybackResults?: RunResult[] }).__fvPlaybackResults = [
      ...((window as unknown as { __fvPlaybackResults?: RunResult[] }).__fvPlaybackResults ?? []),
      res,
    ];
    setResults((xs) => [...xs, res]);
    setStatus('done');
  };

  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <FactoryWorld
        layout={layout}
        assets={assets}
        selectedAssetId={selected}
        cameraMode={mode}
        navigation={null}
        quality="high"
        onSelectAsset={setSelected}
        onCameraModeChange={setMode}
        onPerformanceSample={setPerf}
      />
      <div
        style={{ position: 'absolute', top: 12, left: 12, width: 420, background: 'rgba(15,23,42,0.88)', color: '#e2e8f0', font: '12px/1.4 system-ui', padding: 12, borderRadius: 8 }}
      >
        <div style={{ fontWeight: 600, marginBottom: 6 }}>Voice playback harness</div>
        <div>
          Scene fps: {fpsRef.current.fps.toFixed(1)} {perf ? `(scene ${perf.fps.toFixed(1)} fps, ${perf.frameMs.toFixed(0)} ms/frame)` : ''}
        </div>
        <label style={{ display: 'block', margin: '6px 0' }}>
          Extra main-thread work per frame: {jankMs} ms
          <input type="range" min={0} max={200} step={10} value={jankMs} onChange={(e) => setJankMs(Number(e.target.value))} style={{ width: '100%' }} />
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" data-testid="run-worklet" onClick={() => void run('worklet')} style={{ padding: '4px 8px', background: '#2563eb', borderRadius: 4 }}>
            Play (worklet)
          </button>
          <button type="button" data-testid="run-worker" onClick={() => void run('worker')} style={{ padding: '4px 8px', background: '#059669', borderRadius: 4 }}>
            Play (worker → worklet)
          </button>
          <button type="button" data-testid="run-legacy" onClick={() => void run('legacy')} style={{ padding: '4px 8px', background: '#475569', borderRadius: 4 }}>
            Play (legacy)
          </button>
        </div>
        <div style={{ marginTop: 6 }} data-testid="status">
          {status}
        </div>
        <table style={{ marginTop: 6, width: '100%' }} data-testid="results">
          <thead>
            <tr>
              <th align="left">player</th>
              <th>jank</th>
              <th>stall</th>
              <th>fps</th>
              <th>audio s</th>
              <th>underruns</th>
              <th>gap ms</th>
              <th>preroll</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r, i) => (
              <tr key={i}>
                <td>{r.player}</td>
                <td align="center">{r.jankMs}</td>
                <td align="center">{r.stallMs}</td>
                <td align="center">{r.fps}</td>
                <td align="center">{(r.audioMs / 1000).toFixed(1)}</td>
                <td align="center">{r.underruns}</td>
                <td align="center">{r.gapMs}</td>
                <td align="center">{r.prerollMs}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
