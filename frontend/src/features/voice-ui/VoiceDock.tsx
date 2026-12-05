/** Bottom-centre voice dock: push-to-talk, state, captions, typed fallback, agent activity, settings. */
import { clsx } from 'clsx';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useUiStore } from '@/store/uiStore';
import { useFactoryStore } from '@/store/factoryStore';
import type { VoiceLanguage } from '@/types/contracts';
import type { ToolActivity, TranscriptEntry, VoiceSession } from '@/types/voice';
import { TONE_BG, TONE_TEXT } from '@/utils/status';
import { focusRing, IconButton, Select } from '@/components/ui/primitives';
import {
  IconAlert,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconKeyboard,
  IconMic,
  IconMicOff,
  IconPause,
  IconSend,
  IconShield,
  IconSpeaker,
  IconSpinner,
  IconTool,
  IconX,
} from '@/components/ui/icons';
import { useVoice } from './VoiceProvider';
import { LANGUAGE_NOTE, LANGUAGE_OPTIONS, VOICE_STATE_META, latencySummary, modeLabel } from './voiceLabels';
import { humanize } from '@/utils/format';

function StateIcon({ state }: { state: VoiceSession['state'] }) {
  switch (state) {
    case 'connecting':
    case 'processing':
      return <IconSpinner size={14} />;
    case 'listening':
      return <IconMic size={14} />;
    case 'calling_tool':
      return <IconTool size={14} />;
    case 'speaking':
      return <IconSpeaker size={14} />;
    case 'interrupted':
      return <IconPause size={14} />;
    case 'awaiting_confirmation':
      return <IconShield size={14} />;
    case 'error':
      return <IconAlert size={14} />;
    default:
      return <IconMic size={14} />;
  }
}

function isTypingTarget(el: EventTarget | null) {
  const t = el as HTMLElement | null;
  if (!t) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A' || t.isContentEditable || t.getAttribute('role') === 'option';
}

/** Hold Space anywhere (outside form controls) to talk. */
function useSpacePushToTalk(voice: VoiceSession, enabled: boolean) {
  const ref = useRef(voice);
  ref.current = voice;
  useEffect(() => {
    if (!enabled) return;
    let held = false;
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isTypingTarget(e.target) || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      held = true;
      void ref.current.startCapture();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !held) return;
      e.preventDefault();
      held = false;
      ref.current.stopCapture();
    };
    const blur = () => {
      if (held) ref.current.stopCapture();
      held = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [enabled]);
}

function TalkButton({ voice, disabled }: { voice: VoiceSession; disabled: boolean }) {
  const micMode = useUiStore((s) => s.micMode);
  const capturing = voice.capturing;
  const level = Math.min(1, Math.max(0, voice.inputLevel));
  if (micMode === 'continuous') {
    return (
      <button
        type="button"
        disabled={disabled}
        aria-pressed={!voice.muted}
        onClick={() => voice.setMuted(!voice.muted)}
        className={clsx(
          'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border',
          focusRing,
          voice.muted ? 'border-graphite-500 bg-graphite-800 text-graphite-300' : 'border-accent-500 bg-accent-600 text-white',
          disabled && 'opacity-50',
        )}
        aria-label={voice.muted ? 'Unmute microphone' : 'Mute microphone'}
      >
        {voice.muted ? <IconMicOff size={18} /> : <IconMic size={18} />}
      </button>
    );
  }
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={capturing}
      aria-label={capturing ? 'Release to send' : 'Push to talk (hold, or hold Space)'}
      title="Push to talk: hold this button or hold Space"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        void voice.startCapture();
      }}
      onPointerUp={() => voice.stopCapture()}
      onPointerCancel={() => voice.stopCapture()}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault();
          if (capturing) voice.stopCapture();
          else void voice.startCapture();
        }
      }}
      className={clsx(
        'relative flex h-10 w-10 shrink-0 touch-none items-center justify-center rounded-full border transition-colors select-none',
        focusRing,
        capturing ? 'border-accent-400 bg-accent-600 text-white' : 'border-graphite-500 bg-graphite-800 text-graphite-100 hover:border-accent-500',
        disabled && 'cursor-not-allowed opacity-50',
      )}
    >
      <IconMic size={18} />
      {capturing && (
        <span
          className="pointer-events-none absolute inset-0 rounded-full border-2 border-accent-400"
          style={{ transform: `scale(${1 + level * 0.35})` }}
          aria-hidden="true"
        />
      )}
    </button>
  );
}

function TranscriptView({ entries }: { entries: TranscriptEntry[] }) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [entries.length, entries[entries.length - 1]?.text]);
  if (!entries.length) {
    return <p className="px-1 py-4 text-center text-[13px] text-graphite-500">No conversation yet. Try "Take me to the CNC milling centre".</p>;
  }
  return (
    <ol className="space-y-1.5" aria-label="Conversation transcript">
      {entries.map((t) => (
        <li key={t.id} className="text-[14px] leading-snug">
          <span
            className={clsx(
              'mr-1.5 text-[11px] font-semibold tracking-wider uppercase',
              t.role === 'user' ? 'text-accent-400' : t.role === 'assistant' ? 'text-graphite-300' : 'text-graphite-500',
            )}
          >
            {t.role === 'user' ? 'You' : t.role === 'assistant' ? 'Assistant' : 'System'}
          </span>
          <span className={clsx(t.final ? 'text-graphite-100' : 'text-graphite-400 italic', t.interrupted && 'line-through decoration-graphite-500')}>
            {t.text}
          </span>
          {t.interrupted && (
            <span className="ml-1.5 rounded-md border border-status-warn/50 px-1 text-[11px] text-status-warn">interrupted</span>
          )}
          {!t.final && !t.interrupted && <span className="sr-only"> (partial)</span>}
        </li>
      ))}
      <div ref={endRef} />
    </ol>
  );
}

function ActivityFeed({ items }: { items: ToolActivity[] }) {
  if (!items.length) return <p className="text-[13px] text-graphite-500">No tool calls yet.</p>;
  const recent = [...items].reverse().slice(0, 12);
  return (
    <ul className="space-y-1" aria-label="Agent activity">
      {recent.map((a) => (
        <li key={a.callId} className="rounded-md border border-graphite-700 bg-graphite-900 px-2 py-1">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-mono text-[12px] text-graphite-200">{a.name}</span>
            <span
              className={clsx(
                'flex shrink-0 items-center gap-1 text-[11px] font-medium',
                a.status === 'running' ? 'text-status-info' : a.status === 'ok' ? 'text-status-ok' : 'text-status-crit',
              )}
            >
              {a.status === 'running' ? <IconSpinner size={11} /> : a.status === 'ok' ? <IconCheck size={11} /> : <IconX size={11} />}
              {a.status === 'running' ? 'running' : a.status === 'ok' ? 'ok' : 'error'}
              {a.endedAt && <span className="text-graphite-500 tabular-nums">{a.endedAt - a.startedAt} ms</span>}
            </span>
          </div>
          {a.summary && <p className="mt-0.5 line-clamp-2 text-[12px] text-graphite-400">{a.summary}</p>}
        </li>
      ))}
    </ul>
  );
}

function MicGuidance({ voice }: { voice: VoiceSession }) {
  if (voice.micPermission === 'denied') {
    return (
      <p role="alert" className="rounded-lg border border-white/10 bg-graphite-850/70 px-2.5 py-2 text-[12px] text-graphite-300">
        Microphone access is blocked. Allow it from the site settings (padlock icon in the address bar) and press the mic again, or
        use typed input below.
      </p>
    );
  }
  if (voice.micPermission === 'unavailable') {
    return (
      <p role="alert" className="rounded-lg border border-white/10 bg-graphite-850/70 px-2.5 py-2 text-[12px] text-graphite-300">
        No microphone available in this browser. Use typed input below.
      </p>
    );
  }
  return null;
}

export function VoiceDock() {
  const voice = useVoice();
  const expanded = useUiStore((s) => s.voiceDockExpanded);
  const setExpanded = useUiStore((s) => s.setVoiceDockExpanded);
  const language = useUiStore((s) => s.language);
  const setLanguage = useUiStore((s) => s.setLanguage);
  const micMode = useUiStore((s) => s.micMode);
  const setMicMode = useUiStore((s) => s.setMicMode);
  const deviceId = useUiStore((s) => s.micDeviceId);
  const setDeviceId = useUiStore((s) => s.setMicDeviceId);
  const [text, setText] = useState('');

  const connected = voice.connection === 'connected';
  const offlineText = voice.mode === 'OFFLINE_TEXT';
  const micUsable = connected && !offlineText && voice.micPermission !== 'denied' && voice.micPermission !== 'unavailable';
  useSpacePushToTalk(voice, micUsable && micMode === 'push_to_talk');

  const meta = VOICE_STATE_META[voice.state];
  const mode = modeLabel(voice.mode, voice.liveModel);
  const lastCaption = [...voice.transcript].reverse().find((t) => t.role !== 'system');
  const lat = latencySummary(voice.latency);
  const notIntegrated = voice.error?.code === 'NOT_IMPLEMENTED';

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || !connected) return;
    voice.sendText(t);
    setText('');
  };

  const stateLine =
    voice.connection === 'disconnected'
      ? notIntegrated
        ? 'Voice client not integrated yet'
        : voice.error
          ? voice.error.message
          : 'Voice disconnected'
      : voice.connection === 'reconnecting'
        ? 'Reconnecting voice…'
        : meta.label;

  return (
    <section
      aria-label="Voice assistant"
      className="pointer-events-none fixed bottom-3 left-1/2 z-30 w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 2xl:w-[640px]"
    >
      {expanded && (
        <div className="pointer-events-auto glass-bg fv-fade-in mb-2 flex h-72 overflow-hidden rounded-2xl border">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2" aria-live="polite" aria-relevant="additions text">
              <TranscriptView entries={voice.transcript} />
            </div>
            <form onSubmit={submit} className="flex items-center gap-1.5 border-t border-graphite-700 p-2">
              <IconKeyboard size={15} className="shrink-0 text-graphite-400" />
              <label htmlFor="voice-text-input" className="sr-only">
                Type a message to the assistant
              </label>
              <input
                id="voice-text-input"
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={!connected}
                placeholder={connected ? 'Type instead of speaking, e.g. "CNC Milling Centre A is vibrating"' : 'Typed input needs a voice session'}
                className="h-7 min-w-0 flex-1 rounded-md border border-graphite-600 bg-graphite-850 px-2 text-[13px] text-graphite-100 placeholder:text-graphite-500 focus:border-accent-500 focus:outline-none disabled:opacity-60"
              />
              <IconButton label="Send typed message" type="submit" disabled={!connected || !text.trim()}>
                <IconSend size={14} />
              </IconButton>
            </form>
          </div>
          <div className="flex w-52 shrink-0 flex-col gap-2 overflow-y-auto border-l border-graphite-700 p-2">
            <div>
              <h3 className="mb-1 text-[11px] font-semibold tracking-wider text-graphite-400 uppercase">Agent activity</h3>
              <ActivityFeed items={voice.activity} />
            </div>
            <div className="mt-auto space-y-1.5 border-t border-graphite-700 pt-2">
              <label className="block text-[11px] font-semibold tracking-wider text-graphite-400 uppercase" htmlFor="voice-lang">
                Language
              </label>
              <Select id="voice-lang" value={language} onChange={(e) => setLanguage(e.target.value as VoiceLanguage)} className="h-7 text-[13px]">
                {LANGUAGE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                    {o.validated ? '' : ' (validation pending)'}
                  </option>
                ))}
              </Select>
              <p className="text-[11px] leading-snug text-graphite-500">{LANGUAGE_NOTE}</p>
              <label className="block text-[11px] font-semibold tracking-wider text-graphite-400 uppercase" htmlFor="voice-mic">
                Microphone
              </label>
              <Select id="voice-mic" value={deviceId ?? ''} onChange={(e) => setDeviceId(e.target.value || null)} className="h-7 text-[13px]">
                <option value="">System default</option>
                {voice.inputDevices
                  .filter((d) => d.kind === 'audioinput' && d.deviceId)
                  .map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Microphone ${i + 1}`}
                    </option>
                  ))}
              </Select>
              <Select
                aria-label="Microphone mode"
                value={micMode}
                onChange={(e) => setMicMode(e.target.value as 'push_to_talk' | 'continuous')}
                className="h-7 text-[13px]"
              >
                <option value="push_to_talk">Push-to-talk (recommended in noise)</option>
                <option value="continuous">Continuous (server VAD)</option>
              </Select>
              <dl className="space-y-0.5 text-[11px] text-graphite-400">
                <div className="flex justify-between gap-2">
                  <dt>Voice {lat.voice.metric}</dt>
                  <dd className="text-graphite-200 tabular-nums">{lat.voice.median !== null ? `${lat.voice.median} ms · n=${lat.voice.n}` : '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Typed {lat.text.metric}</dt>
                  <dd className="text-graphite-200 tabular-nums">{lat.text.median !== null ? `${lat.text.median} ms · n=${lat.text.n}` : '—'}</dd>
                </div>
                <div className="text-graphite-500">Median of this session (measured)</div>
              </dl>
            </div>
          </div>
        </div>
      )}

      <div className="pointer-events-auto glass-bg rounded-2xl border">
        <div className="flex items-center gap-3 px-2.5 py-2">
          <TalkButton voice={voice} disabled={!micUsable} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                role="status"
                aria-live="polite"
                className={clsx('flex min-w-0 items-center gap-1.5 text-[13px] font-medium', voice.connection === 'connected' ? TONE_TEXT[meta.tone] : 'text-graphite-400')}
              >
                <StateIcon state={voice.connection === 'connected' ? voice.state : 'idle'} />
                <span className="truncate">{stateLine}</span>
              </span>
              {connected && meta.hint && voice.state !== 'error' && (
                <span className="hidden truncate text-[12px] text-graphite-500 sm:inline">{offlineText && voice.state === 'idle' ? 'Type your report below' : meta.hint}</span>
              )}
            </div>
            <p className="truncate text-[13px] text-graphite-300" title={lastCaption?.text}>
              {lastCaption ? (
                <>
                  <span className="text-graphite-500">{lastCaption.role === 'user' ? 'You: ' : 'Assistant: '}</span>
                  <span className={lastCaption.final ? '' : 'italic'}>{lastCaption.text}</span>
                </>
              ) : (
                <span className="text-graphite-500">
                  {voice.error && !notIntegrated ? `${humanize(voice.error.code)}${voice.error.retryable ? ' · retrying' : ''}` : 'Captions appear here'}
                </span>
              )}
            </p>
          </div>
          <span
            className="hidden shrink-0 items-center gap-1.5 rounded-full border border-graphite-700 bg-graphite-850/70 px-2.5 py-1 text-[11px] md:flex"
            title={`Voice mode: ${mode.label} (${mode.detail})${voice.agentBackend ? ` · agent ${voice.agentBackend}` : ''}`}
          >
            <span className={clsx('h-1.5 w-1.5 rounded-full', TONE_BG[mode.tone])} aria-hidden="true" />
            <span className="font-medium text-graphite-200">{mode.label}</span>
            <span className="text-graphite-400">· {mode.detail}</span>
          </span>
          {voice.connection === 'disconnected' && !notIntegrated && (
            <button
              type="button"
              onClick={() =>
                void voice.start({
                  language,
                  micMode,
                  deviceId: deviceId ?? undefined,
                  context: {
                    selectedAssetId: useFactoryStore.getState().selectedAssetId,
                    currentZoneId: useFactoryStore.getState().cameraPose?.zoneId ?? null,
                    viewMode: useFactoryStore.getState().cameraMode,
                  },
                })
              }
              className={clsx('shrink-0 rounded-lg border border-graphite-600 px-2.5 py-1 text-[12px] font-medium text-graphite-100 hover:bg-graphite-700', focusRing)}
            >
              Reconnect
            </button>
          )}
          <IconButton label={expanded ? 'Collapse voice panel' : 'Expand voice panel (transcript, typed input, settings)'} onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
            {expanded ? <IconChevronDown size={15} /> : <IconChevronUp size={15} />}
          </IconButton>
        </div>
        {(voice.micPermission === 'denied' || voice.micPermission === 'unavailable') &&
          (expanded ? (
            <div className="px-2 pb-2">
              <MicGuidance voice={voice} />
            </div>
          ) : (
            <p role="alert" className="flex items-center gap-1.5 border-t border-white/10 px-3 py-1.5 text-[12px] text-graphite-300">
              <IconMicOff size={13} className="shrink-0 text-status-warn" aria-hidden="true" />
              {voice.micPermission === 'denied' ? 'Microphone blocked' : 'No microphone'}: expand for help, or type your report.
            </p>
          ))}
      </div>
    </section>
  );
}
