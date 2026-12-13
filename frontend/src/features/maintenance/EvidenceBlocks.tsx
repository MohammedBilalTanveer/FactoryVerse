/** Building blocks for showing work-order evidence (proposal card, approval review, work-order detail). */
import { clsx } from 'clsx';
import type { Citation, InventoryCheck, RequiredPart, SopReference, TelemetryMetric, WorkOrder } from '@/types/contracts';
import { Chip, SectionTitle, SimulatedBadge, Tag, focusRing } from '@/components/ui/primitives';
import { IconDoc } from '@/components/ui/icons';
import { formatNumber, humanize } from '@/utils/format';
import { METRIC_STATUS_META, PRIORITY_META, STOCK_META, TONE_TEXT } from '@/utils/status';
import type { SopTarget } from '@/features/assets/SopViewer';

export function AssetTitle({ name, tag, className }: { name: string; tag: string; className?: string }) {
  return (
    <div className={clsx('flex min-w-0 items-baseline gap-2', className)}>
      <span className="truncate text-sm font-semibold text-graphite-100">{name}</span>
      <span className="shrink-0 font-mono text-[12px] text-graphite-400">{tag}</span>
    </div>
  );
}

export function PriorityBlock({ wo }: { wo: Pick<WorkOrder, 'priority' | 'priorityReasons'> }) {
  const p = PRIORITY_META[wo.priority];
  return (
    <div>
      <SectionTitle>Priority</SectionTitle>
      <div className="mt-1 flex items-center gap-2">
        <Chip tone={p.tone}>{p.label}</Chip>
        <span className="text-[12px] text-graphite-400">computed by backend rules</span>
      </div>
      {wo.priorityReasons.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[13px] text-graphite-300">
          {wo.priorityReasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ApprovalRequirement({ wo }: { wo: Pick<WorkOrder, 'requiresSupervisorApproval' | 'approvalReasons'> }) {
  if (!wo.requiresSupervisorApproval) {
    return <p className="text-[13px] text-graphite-300">No supervisor approval needed. The work order is created when you confirm.</p>;
  }
  return (
    <div className="rounded-md border border-status-warn/40 bg-status-warn/5 px-2 py-1.5">
      <p className="text-[13px] font-semibold text-status-warn">Supervisor approval required</p>
      {wo.approvalReasons.length > 0 && (
        <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-[13px] text-graphite-200">
          {wo.approvalReasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** SOP citations (full) when available; falls back to plain references. Each opens the SOP text. */
export function CitationList({
  citations,
  references,
  onOpen,
}: {
  citations: Citation[];
  references: SopReference[];
  onOpen: (t: SopTarget) => void;
}) {
  if (!citations.length && !references.length) {
    return <p className="text-[13px] text-status-warn">No approved SOP was found for this issue.</p>;
  }
  if (citations.length) {
    return (
      <ul className="space-y-1.5">
        {citations.map((c) => (
          <li key={c.chunkId}>
            <button
              type="button"
              onClick={() => onOpen({ sopCode: c.sopCode, section: c.section, page: c.page })}
              className={clsx('w-full rounded-md border border-graphite-700 bg-graphite-850 px-2 py-1.5 text-left hover:border-accent-600', focusRing)}
              aria-label={`${c.sopCode} v${c.version} ${c.section}${c.page !== null ? ` p. ${c.page}` : ''} ${c.title}`}
            >
              <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <IconDoc size={13} className="text-accent-400" />
                <span className="font-mono font-semibold text-graphite-100">{c.sopCode}</span>
                <Tag>v{c.version}</Tag>
                <span className="text-graphite-300">{c.section}</span>
                {c.page !== null && <span className="text-graphite-400">p. {c.page}</span>}
              </div>
              <p className="mt-0.5 text-[12px] text-graphite-400">{c.title}</p>
              <p className="mt-1 line-clamp-3 border-l-2 border-graphite-600 pl-2 text-[13px] text-graphite-200 italic">{c.excerpt}</p>
            </button>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul className="space-y-1">
      {references.map((r) => (
        <li key={`${r.sopCode}-${r.section}`}>
          <button
            type="button"
            onClick={() => onOpen({ sopCode: r.sopCode, section: r.section, page: r.page })}
            className={clsx('flex w-full flex-wrap items-center gap-1.5 rounded-md border border-graphite-700 bg-graphite-850 px-2 py-1 text-left text-[12px] hover:border-accent-600', focusRing)}
          >
            <IconDoc size={13} className="text-accent-400" />
            <span className="font-mono font-semibold text-graphite-100">{r.sopCode}</span>
            <Tag>v{r.version}</Tag>
            <span className="text-graphite-300">{r.section}</span>
            {r.page !== null && <span className="text-graphite-400">p. {r.page}</span>}
            <span className="w-full text-graphite-400">{r.title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Required parts with stock status. Alternatives are shown only when the backend provided them. */
export function PartsList({ parts, inventory }: { parts: RequiredPart[]; inventory?: InventoryCheck['parts'] | null }) {
  if (!parts.length) return <p className="text-[13px] text-graphite-400">No spare parts required.</p>;
  return (
    <ul className="space-y-1">
      {parts.map((p) => {
        const s = STOCK_META[p.stockStatus];
        const alt = inventory?.find((i) => i.part.partNumber === p.partNumber)?.alternatives ?? [];
        return (
          <li
            key={p.partNumber}
            className={clsx('rounded-md border px-2 py-1.5', p.stockStatus === 'OUT_OF_STOCK' ? 'border-status-crit/50 bg-status-crit/5' : 'border-graphite-700 bg-graphite-850')}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-[13px] text-graphite-100">{p.name}</p>
                <p className="font-mono text-[12px] text-graphite-400">
                  {p.partNumber} · qty {p.quantity}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-0.5">
                <Chip tone={s.tone}>{s.label}</Chip>
                <span className="text-[12px] text-graphite-400 tabular-nums">{p.quantityAvailable} available</span>
              </div>
            </div>
            {p.stockStatus === 'OUT_OF_STOCK' && alt.length === 0 && (
              <p className="mt-1 text-[12px] text-status-crit">Out of stock. No approved alternative.</p>
            )}
            {alt.length > 0 && (
              <div className="mt-1 border-t border-graphite-700 pt-1">
                <p className="text-[12px] text-graphite-400">Approved alternative{alt.length > 1 ? 's' : ''}:</p>
                {alt.map((a) => (
                  <p key={a.partNumber} className="text-[12px] text-graphite-200">
                    <span className="font-mono">{a.partNumber}</span> {a.name} ·{' '}
                    <span className={TONE_TEXT[STOCK_META[a.stockStatus].tone]}>
                      {STOCK_META[a.stockStatus].label} ({a.quantityAvailable})
                    </span>
                  </p>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function TelemetryEvidence({ metrics }: { metrics: TelemetryMetric[] }) {
  return (
    <div>
      <SectionTitle right={<SimulatedBadge />}>Telemetry evidence</SectionTitle>
      {metrics.length === 0 ? (
        <p className="mt-1 text-[13px] text-graphite-400">No telemetry attached.</p>
      ) : (
        <ul className="mt-1 grid grid-cols-2 gap-1">
          {metrics.map((m) => {
            const st = METRIC_STATUS_META[m.status];
            return (
              <li key={m.metricKey} className="rounded-md border border-graphite-700 bg-graphite-850 px-2 py-1">
                <p className="truncate text-[12px] text-graphite-400">{m.label}</p>
                <p className="flex items-baseline justify-between gap-1">
                  <span className="text-[14px] font-semibold text-graphite-100 tabular-nums">
                    {formatNumber(m.value, 2)} <span className="text-[12px] font-normal text-graphite-400">{m.unit}</span>
                  </span>
                  <span className={clsx('text-[11px] font-medium', TONE_TEXT[st.tone])}>{st.label}</span>
                </p>
                {(m.warn !== null || m.crit !== null) && (
                  <p className="text-[11px] text-graphite-400 tabular-nums">
                    {m.warn !== null && `warn ${m.direction === 'LOW' ? '≤' : '≥'} ${formatNumber(m.warn, 2)}`}
                    {m.warn !== null && m.crit !== null && ' · '}
                    {m.crit !== null && `crit ${m.direction === 'LOW' ? '≤' : '≥'} ${formatNumber(m.crit, 2)}`}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function HistoryEvidence({ wo }: { wo: Pick<WorkOrder, 'evidence'> }) {
  return (
    <div>
      <SectionTitle right={wo.evidence.repeatIncident ? <Chip tone="warn">Repeat incident</Chip> : undefined}>Maintenance history</SectionTitle>
      <p className="mt-1 text-[13px] text-graphite-300">{wo.evidence.historySummary ?? 'No related history recorded.'}</p>
    </div>
  );
}

export function ReadBack({ wo }: { wo: WorkOrder }) {
  return (
    <dl className="space-y-2">
      <div>
        <dt className="text-[12px] text-graphite-400">Reported symptom</dt>
        <dd className="text-[14px] text-graphite-100">{wo.symptom}</dd>
        <dd className="mt-0.5">
          <Tag mono={false}>{humanize(wo.faultCategory)}</Tag>
        </dd>
      </div>
      <div>
        <dt className="text-[12px] text-graphite-400">Suspected diagnosis (not confirmed)</dt>
        <dd className="text-[14px] text-graphite-100">{wo.diagnosisNote}</dd>
      </div>
      <div>
        <dt className="text-[12px] text-graphite-400">Proposed action</dt>
        <dd className="text-[14px] text-graphite-100">{wo.proposedAction}</dd>
        <dd className="mt-0.5">
          <Tag mono={false}>{humanize(wo.actionType)}</Tag>
        </dd>
      </div>
    </dl>
  );
}
