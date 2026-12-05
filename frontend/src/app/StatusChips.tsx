import { clsx } from 'clsx';
import { useHealth } from '@/hooks/queries';
import { useNow } from '@/hooks/useNow';
import { useConnectionStore } from '@/store/connectionStore';
import { formatTime } from '@/utils/format';
import type { AgentBackend } from '@/types/contracts';
import { TONE_BG, type Tone } from '@/utils/status';

function MiniChip({ tone, label, short, detail, title }: { tone: Tone; label: string; short?: string; detail?: string; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-graphite-700 bg-graphite-850 px-2.5 text-[12px] text-graphite-300"
    >
      <span className={clsx('h-2 w-2 rounded-full', TONE_BG[tone], tone === 'ok' && 'fv-pulse')} aria-hidden="true" />
      <span className={clsx('font-medium whitespace-nowrap text-graphite-200', short && 'hidden 2xl:inline')}>{label}</span>
      {short && <span className="font-medium whitespace-nowrap text-graphite-200 2xl:hidden">{short}</span>}
      {detail && <span className="hidden text-graphite-400 2xl:inline">{detail}</span>}
    </span>
  );
}

export const AGENT_BACKEND_LABEL: Record<AgentBackend, string> = {
  AGENT_RUNTIME: 'Agent Runtime',
  LOCAL_ADK: 'local ADK agent',
  OFFLINE_RULES: 'offline rules (no LLM)',
};

export function EventsChip() {
  const s = useConnectionStore((st) => st.events);
  useNow(5000);
  const map: Record<string, { tone: Tone; text: string }> = {
    idle: { tone: 'muted', text: 'idle' },
    connecting: { tone: 'info', text: 'connecting' },
    live: { tone: 'ok', text: 'live' },
    reconnecting: { tone: 'warn', text: `reconnecting${s.attempt > 1 ? ` (try ${s.attempt})` : ''}` },
    stale: { tone: 'crit', text: 'stale' },
    closed: { tone: 'muted', text: 'closed' },
  };
  const m = map[s.state];
  const since = s.downSince && s.state !== 'live' ? `since ${formatTime(s.downSince)}` : undefined;
  return (
    <MiniChip
      tone={m.tone}
      label={`Events: ${m.text}`}
      detail={since}
      title={`Factory events WebSocket: ${m.text}${since ? ` ${since}` : ''}. Updates to assets and work orders arrive here.`}
    />
  );
}

export function HealthChips() {
  const health = useHealth();
  if (health.isPending) return <MiniChip tone="muted" label="Backend: checking" />;
  if (health.isError) return <MiniChip tone="crit" label="Backend: unreachable" short="Backend down" title="GET /api/health failed" />;
  const h = health.data;
  return (
    <>
      <MiniChip
        tone="warn"
        label="Telemetry: SIMULATED"
        short="Telemetry: SIM"
        detail={h.telemetrySimulator === 'running' ? '' : '(simulator stopped)'}
        title={`Telemetry comes from a simulator (${h.telemetrySimulator}). No real machine data.`}
      />
      <MiniChip
        tone={h.agentBackendMode === 'OFFLINE_RULES' ? 'muted' : 'info'}
        label={`Agent: ${AGENT_BACKEND_LABEL[h.agentBackendMode] ?? h.agentBackendMode}`}
        short={h.agentBackendMode === 'OFFLINE_RULES' ? 'Agent: rules, no LLM' : h.agentBackendMode === 'AGENT_RUNTIME' ? 'Agent Runtime' : 'Agent: local ADK'}
        title={`Agent backend mode ${h.agentBackendMode}; Gemini configured: ${h.geminiConfigured ? 'yes' : 'no'}; DB: ${h.db}; version ${h.version}`}
      />
      {h.db !== 'ok' && <MiniChip tone="crit" label="DB: error" />}
    </>
  );
}
