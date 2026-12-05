/** UNIT tests for the voice session reducer. */
import { describe, expect, it } from 'vitest';
import type { VoiceServerMessage } from '../../../types/contracts';
import { initialVoiceState, voiceReducer, type VoiceAction, type VoiceReducerState } from './voiceReducer';

const run = (actions: VoiceAction[], s: VoiceReducerState = initialVoiceState) => actions.reduce(voiceReducer, s);
const srv = (msg: VoiceServerMessage, at = 1000): VoiceAction => ({ type: 'server', msg, at });

describe('voiceReducer', () => {
  it('applies session.ready', () => {
    const s = run([
      srv({ type: 'session.ready', sessionId: 's1', mode: 'OFFLINE_TEXT', liveModel: null, agentBackend: 'OFFLINE_RULES', outputSampleRate: 24000, languages: ['auto'] }),
    ]);
    expect(s.sessionId).toBe('s1');
    expect(s.mode).toBe('OFFLINE_TEXT');
    expect(s.agentBackend).toBe('OFFLINE_RULES');
  });

  it('upserts partial transcripts per turn and role', () => {
    const s = run([
      srv({ type: 'transcript', role: 'user', text: 'CNC', final: false, turnId: 't1' }),
      srv({ type: 'transcript', role: 'user', text: 'CNC A alli', final: true, turnId: 't1' }),
      srv({ type: 'transcript', role: 'assistant', text: 'CNC Milling', final: false, turnId: 't1' }),
    ]);
    expect(s.transcript).toHaveLength(2);
    expect(s.transcript[0]).toMatchObject({ role: 'user', text: 'CNC A alli', final: true });
    expect(s.currentTurnId).toBe('t1');
  });

  it('marks the assistant entry interrupted on barge-in', () => {
    const s = run([
      srv({ type: 'transcript', role: 'assistant', text: 'Reading back', final: false, turnId: 't2' }),
      srv({ type: 'interrupted', turnId: 't2' }),
    ]);
    expect(s.state).toBe('interrupted');
    expect(s.transcript[0]).toMatchObject({ interrupted: true, final: true });
  });

  it('tracks tool activity from call to result', () => {
    const s = run([
      srv({ type: 'tool.call', callId: 'c1', name: 'run_factory_workflow', args: { request: 'x' } }, 10),
      srv({ type: 'tool.result', callId: 'c1', name: 'run_factory_workflow', ok: false, summary: 'Not submitted' }, 25),
    ]);
    expect(s.activity).toEqual([
      { callId: 'c1', name: 'run_factory_workflow', args: { request: 'x' }, status: 'error', summary: 'Not submitted', startedAt: 10, endedAt: 25 },
    ]);
  });

  it('stores workflow snapshots verbatim', () => {
    const s = run([srv({ type: 'workflow.update', stage: 'NEEDS_CLARIFICATION', assetId: null, workOrder: null, evidence: null, message: 'Which CNC?' }, 7)]);
    expect(s.workflow).toEqual({ stage: 'NEEDS_CLARIFICATION', assetId: null, workOrder: null, evidence: null, message: 'Which CNC?', at: 7 });
  });

  it('computes latency samples, input kind and first playback across clocks', () => {
    const s = run([
      { type: 'local_input', kind: 'text' },
      srv({ type: 'transcript', role: 'user', text: 'hello', final: true, turnId: 't3' }),
      { type: 'playback_delay', turnId: 't3', delayMs: 90 },
      srv({ type: 'latency', turnId: 't3', marks: { t0_endOfSpeech: 1000, t1_firstResponse: 1300, t2_firstAudio: 1450, t4_toolStart: 1310, t5_toolEnd: 2310 } }),
    ]);
    expect(s.latency).toEqual([{ turnId: 't3', firstResponseMs: 300, firstAudioMs: 450, firstPlaybackMs: 540, toolMs: 1000, inputKind: 'text' }]);
    // a later t6 update for the same turn replaces, not duplicates
    const s2 = voiceReducer(s, srv({ type: 'latency', turnId: 't3', marks: { t6_commit: 9000 } }));
    expect(s2.latency).toHaveLength(1);
    expect(s2.latency[0].firstAudioMs).toBe(450);
  });

  it('records errors and resets per session while keeping mic permission', () => {
    let s = run([
      { type: 'mic_permission', permission: 'granted' },
      srv({ type: 'error', code: 'AUDIO_NOT_AVAILABLE', message: 'typed only', retryable: false }),
    ]);
    expect(s.error).toEqual({ code: 'AUDIO_NOT_AVAILABLE', message: 'typed only', retryable: false });
    s = voiceReducer(s, { type: 'reset_session' });
    expect(s.error).toBeNull();
    expect(s.micPermission).toBe('granted');
  });
});
