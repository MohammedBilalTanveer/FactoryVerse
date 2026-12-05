import { clsx } from 'clsx';
import { useEffect, useRef } from 'react';
import { useSopDocument } from '@/hooks/queries';
import { Dialog } from '@/components/ui/Dialog';
import { Chip, ErrorState, SkeletonRows, Tag } from '@/components/ui/primitives';
import { formatDate, humanize } from '@/utils/format';

export interface SopTarget {
  sopCode: string;
  section?: string | null;
  page?: number | null;
}

/** Shows the latest APPROVED version of an SOP (GET /api/knowledge/documents/{sopCode}). */
export function SopViewer({ target, onClose }: { target: SopTarget | null; onClose: () => void }) {
  const doc = useSopDocument(target?.sopCode ?? null);
  const highlightRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (doc.data && highlightRef.current) highlightRef.current.scrollIntoView?.({ block: 'start' });
  }, [doc.data, target?.section]);

  const norm = (s: string) => s.toLowerCase().replace(/^\s*\d+[.)]\s*/, '').trim();
  const isTarget = (section: string) => !!target?.section && (section === target.section || norm(section) === norm(target.section));

  return (
    <Dialog
      open={!!target}
      onClose={onClose}
      width="lg"
      title={
        <span className="flex items-center gap-2">
          <span className="font-mono">{target?.sopCode}</span>
          {doc.data && <span className="font-normal text-graphite-300">{doc.data.title}</span>}
        </span>
      }
      description="Sample procedure authored for the FactoryVerse prototype. Not a manufacturer procedure."
    >
      {doc.isPending && <SkeletonRows rows={6} />}
      {doc.isError && <ErrorState error={doc.error} onRetry={() => void doc.refetch()} />}
      {doc.data && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Tag>v{doc.data.version}</Tag>
            <Chip tone={doc.data.status === 'APPROVED' ? 'ok' : 'warn'}>{humanize(doc.data.status)}</Chip>
            <span className="text-[12px] text-graphite-400">Effective {formatDate(doc.data.effectiveDate)}</span>
            {doc.data.equipmentTypes.map((t) => (
              <Tag key={t} mono={false}>
                {humanize(t)}
              </Tag>
            ))}
          </div>
          {doc.data.sections.map((s, i) => {
            const hit = isTarget(s.section);
            return (
              <section
                key={`${s.section}-${i}`}
                ref={hit ? (el) => void (highlightRef.current = el) : undefined}
                className={clsx('rounded-md border px-3 py-2', hit ? 'border-accent-500/70 bg-accent-500/5' : 'border-graphite-700')}
                aria-current={hit ? 'true' : undefined}
              >
                <h3 className="flex items-baseline justify-between gap-2 text-[14px] font-semibold text-graphite-100">
                  <span>{s.section}</span>
                  {s.page !== null && <span className="text-[12px] font-normal text-graphite-400">p. {s.page}</span>}
                </h3>
                <p className="mt-1 text-[13px] leading-relaxed whitespace-pre-line text-graphite-300">{s.text}</p>
              </section>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}
