import type { VoiceLanguage, VoiceMode, VoiceState } from '@/types/contracts';
import type { LatencySample } from '@/types/voice';
import type { Tone } from '@/utils/status';

export const VOICE_STATE_META: Record<VoiceState, { label: string; tone: Tone; hint?: string }> = {
  idle: { label: 'Ready', tone: 'muted', hint: 'Hold Space or the mic button to talk' },
  connecting: { label: 'Connecting…', tone: 'info' },
  listening: { label: 'Listening…', tone: 'accent', hint: 'Release to send' },
  processing: { label: 'Thinking…', tone: 'info' },
  calling_tool: { label: 'Checking factory systems…', tone: 'info' },
  speaking: { label: 'Speaking…', tone: 'ok', hint: 'Talk to interrupt' },
  interrupted: { label: 'Interrupted', tone: 'warn' },
  awaiting_confirmation: { label: 'Waiting for your confirmation', tone: 'warn', hint: 'Say "yes, submit" or use the Confirm button' },
  error: { label: 'Voice error', tone: 'crit' },
};

export const LANGUAGE_OPTIONS: { value: VoiceLanguage; label: string; validated: boolean }[] = [
  { value: 'auto', label: 'Auto-detect', validated: true },
  { value: 'en-IN', label: 'English (India)', validated: true },
  { value: 'kn-IN', label: 'Kannada-English', validated: false },
  { value: 'hi-IN', label: 'Hindi-English', validated: false },
];

export const LANGUAGE_NOTE = 'Kannada-English & Hindi-English: designed for, validation pending';

export function modeLabel(mode: VoiceMode | null, liveModel: string | null): { label: string; detail: string; tone: Tone } {
  if (mode === 'GEMINI_LIVE') return { label: 'Gemini Live', detail: liveModel ?? 'live audio', tone: 'accent' };
  if (mode === 'OFFLINE_TEXT') return { label: 'Typed input', detail: 'offline rules, no LLM', tone: 'muted' };
  return { label: 'Voice', detail: 'not connected', tone: 'muted' };
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/** Session latency summary: first-audio median per input kind (falls back to first response for typed turns). */
export function latencySummary(samples: LatencySample[]) {
  const voice = samples.filter((s) => s.inputKind === 'voice');
  const text = samples.filter((s) => s.inputKind === 'text');
  const pick = (arr: LatencySample[]) => {
    const audio = arr.map((s) => s.firstAudioMs).filter((v): v is number => v !== null);
    if (audio.length) return { metric: 'first audio', median: median(audio), n: audio.length };
    const resp = arr.map((s) => s.firstResponseMs).filter((v): v is number => v !== null);
    return { metric: 'first response', median: median(resp), n: resp.length };
  };
  return { voice: pick(voice), text: pick(text) };
}
