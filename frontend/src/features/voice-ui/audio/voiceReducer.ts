/**
 * Pure reducer for the voice session state (server frames + local events). No browser APIs here,
 * so it is fully unit-tested in jsdom.
 */
import type { AgentBackend, VoiceMode, VoiceServerMessage, VoiceState } from '../../../types/contracts';
import type { LatencySample, MicPermission, ToolActivity, TranscriptEntry, VoiceSession, WorkflowSnapshot } from '../../../types/voice';

type Marks = Extract<VoiceServerMessage, { type: 'latency' }>['marks'];

export interface VoiceReducerState {
  connection: VoiceSession['connection'];
  state: VoiceState;
  mode: VoiceMode | null;
  agentBackend: AgentBackend | null;
  liveModel: string | null;
  sessionId: string | null;
  micPermission: MicPermission;
  capturing: boolean;
  muted: boolean;
  inputLevel: number;
  transcript: TranscriptEntry[];
  activity: ToolActivity[];
  workflow: WorkflowSnapshot | null;
  latency: LatencySample[];
  error: VoiceSession['error'];
  /** turnId of the most recent server frame that carried one. */
  currentTurnId: string | null;
  /** Kind of input that opened each turn. */
  turnKinds: Record<string, 'voice' | 'text'>;
  nextInputKind: 'voice' | 'text';
  /** Browser-clock delay between first audio chunk received and first audible playback, per turn. */
  playbackDelay: Record<string, number>;
  rawMarks: Record<string, Marks>;
}

export const MAX_TRANSCRIPT = 200;
export const MAX_ACTIVITY = 100;
export const MAX_LATENCY = 50;

export const initialVoiceState: VoiceReducerState = {
  connection: 'disconnected',
  state: 'idle',
  mode: null,
  agentBackend: null,
  liveModel: null,
  sessionId: null,
  micPermission: 'unknown',
  capturing: false,
  muted: false,
  inputLevel: 0,
  transcript: [],
  activity: [],
  workflow: null,
  latency: [],
  error: null,
  currentTurnId: null,
  turnKinds: {},
  nextInputKind: 'voice',
  playbackDelay: {},
  rawMarks: {},
};

export type VoiceAction =
  | { type: 'server'; msg: VoiceServerMessage; at: number }
  | { type: 'connection'; connection: VoiceSession['connection'] }
  | { type: 'mic_permission'; permission: MicPermission }
  | { type: 'capturing'; capturing: boolean }
  | { type: 'muted'; muted: boolean }
  | { type: 'level'; level: number }
  | { type: 'local_input'; kind: 'voice' | 'text' }
  | { type: 'playback_delay'; turnId: string; delayMs: number }
  | { type: 'error'; error: VoiceSession['error'] }
  | { type: 'reset_session' };

function diff(a: number | undefined, b: number | undefined): number | null {
  return a !== undefined && b !== undefined ? Math.max(0, b - a) : null;
}

export function latencyFromMarks(
  turnId: string,
  marks: Marks,
  inputKind: 'voice' | 'text',
  playbackDelayMs: number | undefined,
): LatencySample {
  const firstAudioMs = diff(marks.t0_endOfSpeech, marks.t2_firstAudio);
  return {
    turnId,
    firstResponseMs: diff(marks.t0_endOfSpeech, marks.t1_firstResponse),
    firstAudioMs,
    // server t0→t2 plus browser receive→audible delay (avoids comparing two different clocks)
    firstPlaybackMs: firstAudioMs !== null && playbackDelayMs !== undefined ? firstAudioMs + playbackDelayMs : null,
    toolMs: diff(marks.t4_toolStart, marks.t5_toolEnd),
    inputKind,
  };
}

function upsertLatency(s: VoiceReducerState, turnId: string): LatencySample[] {
  const marks = s.rawMarks[turnId];
  if (!marks) return s.latency;
  const sample = latencyFromMarks(turnId, marks, s.turnKinds[turnId] ?? 'voice', s.playbackDelay[turnId]);
  const rest = s.latency.filter((l) => l.turnId !== turnId);
  return [...rest, sample].slice(-MAX_LATENCY);
}

function upsertTranscript(list: TranscriptEntry[], role: 'user' | 'assistant', turnId: string, text: string, final: boolean, at: number): TranscriptEntry[] {
  const id = `${turnId}:${role}`;
  const idx = list.findIndex((e) => e.id === id);
  if (idx >= 0) {
    const next = list.slice();
    next[idx] = { ...next[idx], text, final };
    return next;
  }
  return [...list, { id, turnId, role, text, final, at }].slice(-MAX_TRANSCRIPT);
}

function onServer(s: VoiceReducerState, msg: VoiceServerMessage, at: number): VoiceReducerState {
  switch (msg.type) {
    case 'session.ready':
      return {
        ...s,
        sessionId: msg.sessionId,
        mode: msg.mode,
        agentBackend: msg.agentBackend,
        liveModel: msg.liveModel,
        error: null,
      };
    case 'state':
      return { ...s, state: msg.state };
    case 'transcript': {
      let turnKinds = s.turnKinds;
      let nextInputKind = s.nextInputKind;
      if (msg.role === 'user' && !(msg.turnId in turnKinds)) {
        turnKinds = { ...turnKinds, [msg.turnId]: nextInputKind };
        nextInputKind = 'voice';
      }
      return {
        ...s,
        turnKinds,
        nextInputKind,
        currentTurnId: msg.turnId,
        transcript: upsertTranscript(s.transcript, msg.role, msg.turnId, msg.text, msg.final, at),
      };
    }
    case 'interrupted':
      return {
        ...s,
        currentTurnId: msg.turnId,
        state: 'interrupted',
        transcript: s.transcript.map((e) => (e.turnId === msg.turnId && e.role === 'assistant' ? { ...e, interrupted: true, final: true } : e)),
      };
    case 'tool.call':
      return {
        ...s,
        activity: [...s.activity, { callId: msg.callId, name: msg.name, args: msg.args, status: 'running' as const, startedAt: at }].slice(-MAX_ACTIVITY),
      };
    case 'tool.result': {
      const found = s.activity.some((a) => a.callId === msg.callId);
      const activity = found
        ? s.activity.map((a) =>
            a.callId === msg.callId ? { ...a, status: msg.ok ? ('ok' as const) : ('error' as const), summary: msg.summary, endedAt: at } : a,
          )
        : [...s.activity, { callId: msg.callId, name: msg.name, args: {}, status: msg.ok ? ('ok' as const) : ('error' as const), summary: msg.summary, startedAt: at, endedAt: at }].slice(-MAX_ACTIVITY);
      return { ...s, activity };
    }
    case 'workflow.update':
      return {
        ...s,
        workflow: { stage: msg.stage, assetId: msg.assetId, workOrder: msg.workOrder, evidence: msg.evidence, message: msg.message, at },
      };
    case 'latency': {
      const rawMarks = { ...s.rawMarks, [msg.turnId]: { ...(s.rawMarks[msg.turnId] ?? {}), ...msg.marks } };
      const next = { ...s, rawMarks };
      return { ...next, latency: upsertLatency(next, msg.turnId) };
    }
    case 'error':
      return { ...s, error: { code: msg.code, message: msg.message, retryable: msg.retryable } };
    case 'ui.navigate':
    case 'ui.select_asset':
    case 'ui.navigate_page':
    case 'ui.show_summary':
      return s;
    default:
      return s;
  }
}

export function voiceReducer(s: VoiceReducerState, a: VoiceAction): VoiceReducerState {
  switch (a.type) {
    case 'server':
      return onServer(s, a.msg, a.at);
    case 'connection':
      return { ...s, connection: a.connection, state: a.connection === 'connected' ? s.state : a.connection === 'disconnected' ? 'idle' : 'connecting' };
    case 'mic_permission':
      return { ...s, micPermission: a.permission };
    case 'capturing':
      return { ...s, capturing: a.capturing, inputLevel: a.capturing ? s.inputLevel : 0 };
    case 'muted':
      return { ...s, muted: a.muted };
    case 'level':
      return Math.abs(a.level - s.inputLevel) < 0.01 ? s : { ...s, inputLevel: a.level };
    case 'local_input':
      return { ...s, nextInputKind: a.kind };
    case 'playback_delay': {
      if (a.turnId in s.playbackDelay) return s;
      const next = { ...s, playbackDelay: { ...s.playbackDelay, [a.turnId]: a.delayMs } };
      return { ...next, latency: upsertLatency(next, a.turnId) };
    }
    case 'error':
      return { ...s, error: a.error };
    case 'reset_session':
      return { ...initialVoiceState, micPermission: s.micPermission, muted: s.muted, connection: s.connection };
    default:
      return s;
  }
}
