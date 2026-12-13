import { useNavigate } from 'react-router-dom';
import { useSummaryStore } from '@/store/summaryStore';
import { resolvePageTarget } from './commandRegistry';

const TONE: Record<string, string> = {
  ok: 'text-emerald-300',
  warn: 'text-amber-300',
  crit: 'text-red-300',
  info: 'text-sky-300',
};

/** Dismissible read-only answer card. Announced politely to screen readers. */
export function AssistantSummaryCard() {
  const summary = useSummaryStore((s) => s.summary);
  const dismiss = useSummaryStore((s) => s.dismiss);
  const navigate = useNavigate();
  if (!summary) return null;
  const target = summary.page ? resolvePageTarget(summary.page, summary.params) : null;
  return (
    <section
      role="status"
      aria-live="polite"
      aria-label={summary.title}
      data-testid="assistant-summary"
      data-map-overlay
      className="pointer-events-auto fixed bottom-24 right-4 z-40 w-[min(26rem,calc(100vw-2rem))] rounded-xl border border-graphite-700 bg-graphite-900/95 p-4 shadow-xl"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-graphite-50">{summary.title}</h2>
        <button type="button" onClick={dismiss} aria-label="Dismiss summary" className="rounded px-1.5 text-graphite-400 hover:text-graphite-100 focus-visible:outline focus-visible:outline-2">
          ✕
        </button>
      </div>
      <p className="mt-1 text-[13px] text-graphite-200">{summary.headline}</p>
      {summary.counts.length > 0 && (
        <dl className="mt-3 grid grid-cols-3 gap-2">
          {summary.counts.map((c) => (
            <div key={c.label} className="rounded-lg bg-graphite-800 px-2 py-1.5">
              <dd className={`text-[18px] font-semibold tabular-nums ${TONE[c.tone ?? 'info']}`}>{c.value}</dd>
              <dt className="text-[11px] text-graphite-400">{c.label}</dt>
            </div>
          ))}
        </dl>
      )}
      {summary.items.length > 0 && (
        <ul className="mt-3 space-y-1 text-[12px]">
          {summary.items.map((i, idx) => (
            <li key={idx} className="text-graphite-200">
              {i.primary}
              {i.secondary && <span className="block text-graphite-400">{i.secondary}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-graphite-400">
        <span>
          {summary.simulated && <span className="mr-1 rounded bg-amber-900/60 px-1.5 py-0.5 text-amber-200">SIMULATED</span>}
          {summary.source} · {new Date(summary.generatedAt).toLocaleTimeString()}
        </span>
        {target && (
          <button type="button" onClick={() => navigate(target)} className="rounded bg-graphite-700 px-2 py-1 text-graphite-50 hover:bg-graphite-600">
            Open list
          </button>
        )}
      </div>
    </section>
  );
}
