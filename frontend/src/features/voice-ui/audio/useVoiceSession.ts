/**
 * Browser voice client for /ws/voice (API_CONTRACTS.md §6). Implements `VoiceSession` (types/voice.ts).
 *
 * - WebSocket `${VITE_WS_BASE_URL || same-origin}/ws/voice`; the first frame authenticates
 *   (token: localStorage['fv.accessToken'], never in the URL). It is run in a Web Worker (voice-socket.worker.ts) that sends assistant audio straight to the playback
 *   worklet and flushes it on `interrupted`, so render-loop stalls cannot starve playback; automatic reconnect with exponential backoff (not after an auth failure or an explicit end()).
 * - Microphone: permission tracking, device enumeration/selection, AudioWorklet capture at the
 *   context's native rate, anti-aliased resampling to 16 kHz, PCM16 LE 20 ms frames, level meter,
 *   push-to-talk and continuous modes, mute.
 * - Playback: 24 kHz PCM16 through an AudioWorklet jitter buffer (playback.ts), flushed immediately on
 *   `interrupted`. Binary frames are handed to it before any other work so render-loop stalls only
 *   eat into the pre-roll instead of the audio.
 * - State: transcript / tool activity / workflow / latency (incl. first audible playback) via a pure reducer.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { VoiceClientMessage, VoiceContext, VoiceServerMessage } from '../../../types/contracts';
import type { MicPermission, VoiceSession, VoiceSessionOptions } from '../../../types/voice';
import { MicCapture } from './capture';
import { INPUT_SAMPLE_RATE } from './pcm';
import { PcmPlayer } from './playback';
import { isAudioReceived, openVoiceSocket, type VoiceSocketLike } from './voice-socket.worker';
import { initialVoiceState, voiceReducer } from './voiceReducer';

const TOKEN_KEY = 'fv.accessToken';
const MAX_RECONNECTS = 6;
const AUTH_CLOSE_CODE = 4401;

type UiCommand = Extract<VoiceServerMessage, { type: 'ui.navigate' | 'ui.select_asset' | 'ui.navigate_page' | 'ui.show_summary' }>;

export function voiceSocketUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  let base = (env?.VITE_WS_BASE_URL ?? '').trim().replace(/\/+$/, '');
  if (base) base = base.replace(/^http(s?):\/\//, 'ws$1://');
  else base = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
  return `${base}/ws/voice`;
}

/** Exponential backoff with up to 25 % jitter, so clients do not all return at once after a server restart. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(500 * 2 ** Math.max(0, attempt - 1), 10_000);
  return Math.round(base * (0.75 + 0.25 * random()));
}

export function useVoiceSession(): VoiceSession {
  const [s, dispatch] = useReducer(voiceReducer, initialVoiceState);
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);

  const stateRef = useRef(s);
  stateRef.current = s;
  const wsRef = useRef<(VoiceSocketLike & { audioRouted: boolean }) | null>(null);
  const optsRef = useRef<VoiceSessionOptions | null>(null);
  const genRef = useRef(0);
  const endedRef = useRef(true);
  const attemptRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handlersRef = useRef(new Set<(m: UiCommand) => void>());
  const capturingRef = useRef(false);
  /** Identifies the latest start/stop of the microphone; an older `startCapture` still waiting gives up. */
  const captureGenRef = useRef(0);
  const lastLevelAt = useRef(0);
  const audioTurnRef = useRef<{ turnId: string | null; firstRecvAt: number }>({ turnId: null, firstRecvAt: 0 });

  const send = useCallback((msg: VoiceClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }, []);

  const captureRef = useRef<MicCapture | null>(null);
  const playerRef = useRef<PcmPlayer | null>(null);
  const capture = useCallback((): MicCapture => {
    if (!captureRef.current) {
      captureRef.current = new MicCapture({
        onFrame: (buf) => {
          const ws = wsRef.current;
          if (capturingRef.current && ws && ws.readyState === WebSocket.OPEN) ws.send(buf);
        },
        onLevel: (level) => {
          const now = performance.now();
          if (now - lastLevelAt.current > 100 || level === 0) {
            lastLevelAt.current = now;
            dispatch({ type: 'level', level });
          }
        },
      });
    }
    return captureRef.current;
  }, []);
  const player = useCallback((): PcmPlayer => {
    if (!playerRef.current) {
      const p = new PcmPlayer({ prerollMs: 160, maxPrerollMs: 400 });
      p.onFirstPlayback = (at) => {
        const t = audioTurnRef.current;
        if (t.turnId) dispatch({ type: 'playback_delay', turnId: t.turnId, delayMs: Math.max(0, at - t.firstRecvAt) });
      };
      playerRef.current = p;
      // Dev-only handle for checking playback health (underruns / gap ms) from the console.
      if ((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) (window as unknown as { __fvPlayback?: PcmPlayer }).__fvPlayback = p;
    }
    return playerRef.current;
  }, []);

  // ── microphone permission & devices ──
  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setInputDevices(all.filter((d) => d.kind === 'audioinput'));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      dispatch({ type: 'mic_permission', permission: 'unavailable' });
      return;
    }
    let status: PermissionStatus | null = null;
    const apply = () => status && dispatch({ type: 'mic_permission', permission: status.state as MicPermission });
    navigator.permissions
      ?.query({ name: 'microphone' as PermissionName })
      .then((st) => {
        status = st;
        apply();
        st.onchange = apply;
      })
      .catch(() => undefined);
    void refreshDevices();
    const onChange = () => void refreshDevices();
    navigator.mediaDevices.addEventListener?.('devicechange', onChange);
    return () => {
      navigator.mediaDevices.removeEventListener?.('devicechange', onChange);
      if (status) status.onchange = null;
    };
  }, [refreshDevices]);

  // ── capture ──
  const startCapture = useCallback(async () => {
    if (capturingRef.current) return;
    const st = stateRef.current;
    if (st.mode !== 'GEMINI_LIVE') {
      dispatch({
        type: 'error',
        error: {
          code: 'AUDIO_NOT_AVAILABLE',
          message: 'Voice audio needs Gemini Live; this session is offline (typed input only).',
          retryable: false,
        },
      });
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      dispatch({ type: 'mic_permission', permission: 'unavailable' });
      return;
    }
    const request = ++captureGenRef.current;
    const overtaken = () => request !== captureGenRef.current;
    try {
      if (!(await capture().openMic(optsRef.current?.deviceId))) return;
      dispatch({ type: 'mic_permission', permission: 'granted' });
      void refreshDevices();
    } catch (e) {
      if (overtaken()) return;
      const name = (e as { name?: string }).name;
      const denied = name === 'NotAllowedError' || name === 'SecurityError';
      dispatch({ type: 'mic_permission', permission: denied ? 'denied' : 'unavailable' });
      dispatch({
        type: 'error',
        error: { code: denied ? 'MIC_PERMISSION_DENIED' : 'MIC_UNAVAILABLE', message: String((e as Error).message ?? e), retryable: !denied },
      });
      return;
    }
    if (overtaken()) return; // released or ended while the permission prompt was open
    await player().resume();
    if (overtaken()) return;
    await capture().startStreaming();
    if (overtaken()) {
      captureRef.current?.stopStreaming();
      return;
    }
    capturingRef.current = true;
    dispatch({ type: 'local_input', kind: 'voice' });
    dispatch({ type: 'capturing', capturing: true });
  }, [capture, player, refreshDevices]);

  const stopCapture = useCallback(() => {
    captureGenRef.current += 1;
    if (!capturingRef.current) return;
    captureRef.current?.stopStreaming(); // sends the remaining partial frame
    capturingRef.current = false;
    send({ type: 'audio.stream_end' });
    dispatch({ type: 'capturing', capturing: false });
  }, [send]);

  // ── socket ──
  const connect = useCallback(
    (gen: number) => {
      const token = typeof localStorage !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null;
      if (!token) {
        dispatch({ type: 'connection', connection: 'disconnected' });
        dispatch({ type: 'error', error: { code: 'UNAUTHENTICATED', message: 'Sign in before starting voice.', retryable: false } });
        return;
      }
      dispatch({ type: 'connection', connection: attemptRef.current ? 'reconnecting' : 'connecting' });
      const ws = openVoiceSocket(voiceSocketUrl(), player().createSourcePort());
      wsRef.current = ws;

      ws.onopen = () => {
        if (gen !== genRef.current) return ws.close(1000);
        dispatch({ type: 'connection', connection: 'connected' });
        const o = optsRef.current;
        ws.send(JSON.stringify({ type: 'auth', token } satisfies VoiceClientMessage));
        ws.send(
          JSON.stringify({
            type: 'session.start',
            language: o?.language ?? 'auto',
            context: o?.context ?? { selectedAssetId: null, currentZoneId: null, viewMode: 'overview' },
            inputSampleRate: INPUT_SAMPLE_RATE,
          } satisfies VoiceClientMessage),
        );
      };

      ws.onmessage = (ev: MessageEvent) => {
        if (gen !== genRef.current) return;
        const routed = isAudioReceived(ev.data);
        if (routed || ev.data instanceof ArrayBuffer) {
          const turnId = stateRef.current.currentTurnId;
          if (audioTurnRef.current.turnId !== turnId) {
            audioTurnRef.current = { turnId, firstRecvAt: routed ? ev.data.at : Date.now() };
            player().armFirstPlayback();
          }
          // Routed audio is already in the worklet (sent by the socket worker); only the fallback enqueues.
          if (!routed) player().enqueue(ev.data as ArrayBuffer);
          return;
        }
        let msg: VoiceServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as VoiceServerMessage;
        } catch {
          return;
        }
        if (msg.type === 'interrupted') {
          // With routed audio the socket worker already flushed the worklet, in order with the audio
          // stream; flushing again from here could drop the start of the next turn.
          if (!ws.audioRouted) player().flush();
          audioTurnRef.current = { turnId: null, firstRecvAt: 0 };
        }
        dispatch({ type: 'server', msg, at: Date.now() });
        if (msg.type === 'ui.navigate' || msg.type === 'ui.select_asset' || msg.type === 'ui.navigate_page' || msg.type === 'ui.show_summary') {
          for (const h of handlersRef.current) {
            try {
              h(msg);
            } catch {
              /* handler errors must not break the socket */
            }
          }
        } else if (msg.type === 'session.ready') {
          // Only a working session resets the backoff: a server that accepts and then drops us must not be hammered.
          attemptRef.current = 0;
          stateRef.current = { ...stateRef.current, mode: msg.mode };
          if (optsRef.current?.micMode === 'continuous' && msg.mode === 'GEMINI_LIVE') void startCapture();
        }
      };

      ws.onclose = (ev: CloseEvent) => {
        if (wsRef.current !== null && wsRef.current !== ws) return; // an old socket: the current one is unaffected
        wsRef.current = null;
        captureGenRef.current += 1;
        if (capturingRef.current) {
          captureRef.current?.stopStreaming();
          capturingRef.current = false;
          dispatch({ type: 'capturing', capturing: false });
        }
        if (gen !== genRef.current || endedRef.current) return;
        if (ev.code === AUTH_CLOSE_CODE) {
          dispatch({ type: 'connection', connection: 'disconnected' });
          dispatch({ type: 'error', error: { code: 'UNAUTHENTICATED', message: 'Voice session rejected: sign in again.', retryable: false } });
          return;
        }
        attemptRef.current += 1;
        if (attemptRef.current > MAX_RECONNECTS) {
          dispatch({ type: 'connection', connection: 'disconnected' });
          dispatch({ type: 'error', error: { code: 'VOICE_DISCONNECTED', message: 'Voice connection lost.', retryable: true } });
          return;
        }
        dispatch({ type: 'connection', connection: 'reconnecting' });
        timerRef.current = setTimeout(() => connect(gen), backoffMs(attemptRef.current));
      };
    },
    [player, startCapture],
  );

  const teardown = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'session.end' } satisfies VoiceClientMessage));
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(1000);
    }
    capturingRef.current = false;
    captureGenRef.current += 1;
    void captureRef.current?.close();
    playerRef.current?.detachSource();
  }, []);

  const start = useCallback(
    async (options: VoiceSessionOptions) => {
      teardown();
      genRef.current += 1;
      endedRef.current = false;
      attemptRef.current = 0;
      optsRef.current = options;
      dispatch({ type: 'reset_session' });
      void player().resume();
      connect(genRef.current);
    },
    [connect, player, teardown],
  );

  const end = useCallback(() => {
    endedRef.current = true;
    genRef.current += 1;
    teardown();
    dispatch({ type: 'capturing', capturing: false });
    dispatch({ type: 'connection', connection: 'disconnected' });
  }, [teardown]);

  const setMuted = useCallback((muted: boolean) => {
    capture().setMuted(muted); // remembered even when the microphone is not open yet
    dispatch({ type: 'muted', muted });
  }, [capture]);

  const sendText = useCallback(
    (text: string) => {
      const t = text.trim();
      if (!t) return;
      dispatch({ type: 'local_input', kind: 'text' });
      if (!send({ type: 'text.input', text: t })) {
        dispatch({ type: 'error', error: { code: 'NOT_CONNECTED', message: 'Voice session is not connected.', retryable: true } });
      }
    },
    [send],
  );

  const updateContext = useCallback(
    (context: VoiceContext) => {
      if (optsRef.current) optsRef.current = { ...optsRef.current, context };
      send({ type: 'context.update', context });
    },
    [send],
  );

  const notifyUiEvent = useCallback(
    (event: 'work_order.confirmed_via_ui' | 'work_order.cancelled_via_ui', workOrderId: string) => {
      send({ type: 'ui.event', event, workOrderId });
    },
    [send],
  );

  const onUiCommand = useCallback((handler: (m: UiCommand) => void) => {
    handlersRef.current.add(handler);
    return () => {
      handlersRef.current.delete(handler);
    };
  }, []);

  useEffect(
    () => () => {
      endedRef.current = true;
      genRef.current += 1;
      teardown();
      void playerRef.current?.close();
    },
    [teardown],
  );

  return useMemo<VoiceSession>(
    () => ({
      connection: s.connection,
      state: s.state,
      mode: s.mode,
      agentBackend: s.agentBackend,
      liveModel: s.liveModel,
      sessionId: s.sessionId,
      micPermission: s.micPermission,
      inputDevices,
      capturing: s.capturing,
      muted: s.muted,
      inputLevel: s.inputLevel,
      transcript: s.transcript,
      activity: s.activity,
      workflow: s.workflow,
      latency: s.latency,
      error: s.error,
      start,
      end,
      startCapture,
      stopCapture,
      setMuted,
      sendText,
      updateContext,
      notifyUiEvent,
      onUiCommand,
    }),
    [s, inputDevices, start, end, startCapture, stopCapture, setMuted, sendText, updateContext, notifyUiEvent, onUiCommand],
  );
}
