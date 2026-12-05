import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconClose } from '@/components/ui/icons';
import { Button, Chip, ErrorState, IconButton, InlineError, KeyValue, SectionTitle, SkeletonRows, Tag } from '@/components/ui/primitives';
import { useAuthStore } from '@/store/authStore';
import { formatDateTime, humanize } from '@/utils/format';
import type { Tone } from '@/utils/status';
import { canApproveKnowledge, canManageKnowledge, knowledgeLibraryApi, type DocStatus, type EmbeddingStatus, type IngestionStatus, type KnowledgeDocDetail } from './api';

export const STATUS_TONE: Record<DocStatus, Tone> = {
  APPROVED: 'ok',
  NEEDS_REVIEW: 'warn',
  UPLOADED: 'info',
  PROCESSING: 'info',
  SUPERSEDED: 'muted',
  ARCHIVED: 'muted',
  DRAFT: 'muted',
};
export const INGESTION_TONE: Record<IngestionStatus, Tone> = { SUCCEEDED: 'ok', FAILED: 'crit', PROCESSING: 'info', PENDING: 'info' };
const EMBEDDING_TONE: Record<EmbeddingStatus, Tone> = { SUCCEEDED: 'ok', PARTIAL: 'warn', FAILED: 'crit', PENDING: 'info', NOT_CONFIGURED: 'muted' };

export function StatusChip({ status }: { status: DocStatus }) {
  return <Chip tone={STATUS_TONE[status]}>{humanize(status)}</Chip>;
}
export function IngestionChip({ status }: { status: IngestionStatus }) {
  return <Chip tone={INGESTION_TONE[status]}>Ingestion: {humanize(status)}</Chip>;
}

type Action = 'submit-review' | 'approve' | 'supersede' | 'archive' | 'reingest';

export function DocumentDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const query = useQuery({
    queryKey: ['knowledge', 'detail', id],
    queryFn: () => knowledgeLibraryApi.detail(id),
    refetchInterval: (q) => {
      const s = q.state.data?.ingestionStatus;
      return s === 'PENDING' || s === 'PROCESSING' ? 2000 : false;
    },
  });
  const act = useMutation({
    mutationFn: (a: Action) => knowledgeLibraryApi.action(id, a),
    onSuccess: (doc) => {
      qc.setQueryData(['knowledge', 'detail', id], doc);
      void qc.invalidateQueries({ queryKey: ['knowledge', 'list'] });
    },
  });

  return (
    <aside aria-label="Document detail" className="flex w-[460px] shrink-0 flex-col border-l border-graphite-700 bg-graphite-900 shadow-[-12px_0_32px_rgb(0_0_0/0.25)]">
      <div className="flex items-center justify-between border-b border-graphite-700 py-1 pr-1 pl-3">
        <h2 className="font-mono text-[13px] text-graphite-200">{query.data ? `${query.data.sopCode} v${query.data.version}` : 'Document'}</h2>
        <IconButton label="Close document detail" onClick={onClose}>
          <IconClose size={14} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {query.isPending && <SkeletonRows rows={6} />}
        {query.error && <ErrorState error={query.error} onRetry={() => void query.refetch()} compact />}
        {query.data && (
          <Body doc={query.data} role={user?.role} userId={user?.id} onAct={(a) => act.mutate(a)} busy={act.isPending} error={act.error} />
        )}
      </div>
    </aside>
  );
}

function Body({ doc, role, userId, onAct, busy, error }: { doc: KnowledgeDocDetail; role: string | undefined; userId: string | undefined; onAct: (a: Action) => void; busy: boolean; error: unknown }) {
  const manage = canManageKnowledge(role as never);
  const approve = canApproveKnowledge(role as never);
  const own = !!userId && doc.uploadedBy === userId;
  const ingested = doc.ingestionStatus === 'SUCCEEDED';
  const editable = !['APPROVED', 'SUPERSEDED', 'ARCHIVED'].includes(doc.status);
  const pages = doc.pageCount ? `${doc.pageCount}${doc.pageApproximate ? ' (approximate)' : ''}` : '—';
  return (
    <>
      <div>
        <h3 className="text-sm font-semibold text-graphite-100">{doc.title}</h3>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <StatusChip status={doc.status} />
          <IngestionChip status={doc.ingestionStatus} />
          <Chip tone={EMBEDDING_TONE[doc.embeddingStatus]} title="Semantic search needs embedded chunks">
            Embeddings: {humanize(doc.embeddingStatus)}
          </Chip>
        </div>
        {doc.ingestionError && (
          <p role="alert" className="mt-2 text-[13px] break-words text-status-crit">
            {doc.ingestionError}
          </p>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
        <KeyValue label="Type">{humanize(doc.documentType)}</KeyValue>
        <KeyValue label="Language">{doc.language}</KeyValue>
        <KeyValue label="Manufacturer / model">{[doc.manufacturer, doc.model].filter(Boolean).join(' / ') || '—'}</KeyValue>
        <KeyValue label="Pages">{pages}</KeyValue>
        <KeyValue label="Effective">{doc.effectiveDate}</KeyValue>
        <KeyValue label="Approved">{doc.approvedAt ? formatDateTime(doc.approvedAt) : '—'}</KeyValue>
        <KeyValue label="Source">{doc.sourceType === 'SEEDED' ? 'Seeded sample (no stored file)' : doc.sourceFileName || 'Uploaded file'}</KeyValue>
        <KeyValue label="Checksum">{doc.fileChecksum ? <span className="font-mono text-[12px]" title={doc.fileChecksum}>{doc.fileChecksum.slice(0, 12)}…</span> : '—'}</KeyValue>
        <KeyValue label="Embedding model">{doc.embeddingModel ?? '—'}</KeyValue>
        <KeyValue label="Last updated">{doc.updatedAt ? formatDateTime(doc.updatedAt) : '—'}</KeyValue>
      </dl>
      <div className="flex flex-wrap gap-1">
        {doc.equipmentTypes.map((t) => (
          <Tag key={t} mono={false}>
            {humanize(t)}
          </Tag>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2" aria-label="Document actions">
        {doc.status === 'APPROVED' && doc.hasFile && (
          <a className="text-[13px] text-accent-400 hover:underline" href={knowledgeLibraryApi.fileUrl(doc.id)} target="_blank" rel="noreferrer">
            Open original file
          </a>
        )}
        {manage && editable && doc.status !== 'NEEDS_REVIEW' && (
          <Button size="sm" disabled={!ingested || busy} onClick={() => onAct('submit-review')}>
            Submit for review
          </Button>
        )}
        {manage && editable && doc.hasFile && (
          <Button size="sm" disabled={busy || doc.ingestionStatus === 'PROCESSING'} onClick={() => onAct('reingest')}>
            Re-ingest
          </Button>
        )}
        {approve && doc.status === 'NEEDS_REVIEW' && (
          <Button size="sm" variant="success" disabled={busy || own} title={own ? 'You uploaded this document; another approver is required.' : undefined} onClick={() => onAct('approve')}>
            Approve
          </Button>
        )}
        {approve && doc.status === 'APPROVED' && (
          <Button size="sm" disabled={busy} onClick={() => onAct('supersede')}>
            Mark superseded
          </Button>
        )}
        {manage && doc.status !== 'ARCHIVED' && (
          <Button size="sm" variant="danger" disabled={busy} onClick={() => onAct('archive')}>
            Archive
          </Button>
        )}
        {!manage && <span className="text-[12px] text-graphite-500">Only approved documents are shown to your role; actions need a supervisor.</span>}
      </div>
      {own && approve && doc.status === 'NEEDS_REVIEW' && <p className="text-[12px] text-graphite-400">You uploaded this document, so someone else must approve it.</p>}
      {error ? <InlineError error={error} /> : null}

      <section>
        <SectionTitle>Chunks ({doc.chunks.length})</SectionTitle>
        {doc.chunks.length === 0 ? (
          <p className="mt-1 text-[13px] text-graphite-400">No chunks yet.</p>
        ) : (
          <ul className="mt-1 space-y-1.5">
            {doc.chunks.map((c) => (
              <li key={c.id} className="rounded-lg border border-graphite-700 bg-graphite-850/60 p-2">
                <div className="flex flex-wrap items-center gap-x-2 text-[12px] text-graphite-300">
                  <span className="font-medium">{c.headingPath}</span>
                  <span className="text-graphite-500">
                    p. {c.page ?? '—'}
                    {c.pageEnd && c.pageEnd !== c.page ? `–${c.pageEnd}` : ''}
                  </span>
                  <span className="text-graphite-500">{c.tokenEstimate ?? '?'} tok</span>
                  {c.embedded && <span className="text-status-ok">embedded</span>}
                </div>
                <p className="mt-0.5 line-clamp-2 text-[12px] text-graphite-400">{c.excerpt}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <SectionTitle>Ingestion log</SectionTitle>
        {doc.ingestionLog.length === 0 ? (
          <p className="mt-1 text-[13px] text-graphite-400">No log entries.</p>
        ) : (
          <ol className="mt-1 space-y-1 text-[12px]">
            {doc.ingestionLog.map((l, i) => (
              <li key={`${l.at}-${i}`} className="flex flex-wrap gap-x-2 text-graphite-300">
                <time className="text-graphite-500 tabular-nums">{formatDateTime(l.at)}</time>
                <span className="font-mono">{l.action.replace('knowledge.', '')}</span>
                {l.details && <span className="text-graphite-500">{summarise(l.details)}</span>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}

function summarise(d: Record<string, unknown>): string {
  return Object.entries(d)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(' ');
}
