import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { IconSearch } from '@/components/ui/icons';
import { Button, Chip, EmptyState, Field, InlineError, Input, Panel } from '@/components/ui/primitives';
import { humanize } from '@/utils/format';
import { knowledgeLibraryApi, type KnowledgeQueryResponse, type ModeReason } from './api';

const REASON_TEXT: Record<ModeReason, string> = {
  NOT_CONFIGURED: 'No embedding model is configured, so only keyword search ran.',
  EMBEDDING_FAILED: 'The query embedding failed; fell back to keyword search.',
  NO_EMBEDDED_CHUNKS: 'No approved chunk has an embedding yet; only keyword search ran.',
  EMBEDDING_MODEL_MISMATCH: 'Stored embeddings use a different model or dimension than the configured one; only keyword search ran.',
};

export function pageLabel(page: number | null, pageEnd: number | null): string {
  if (page === null) return 'page —';
  return pageEnd && pageEnd !== page ? `pages ${page}–${pageEnd}` : `page ${page}`;
}

/** Runs POST /api/knowledge/search and shows exactly what the agent would receive: mode, why, and ranked citations. */
export function TestQueryPanel() {
  const [query, setQuery] = useState('');
  const [assetId, setAssetId] = useState('');
  const mutation = useMutation({
    mutationFn: () => knowledgeLibraryApi.query({ query: query.trim(), ...(assetId.trim() && { assetId: assetId.trim() }), topK: 6 }),
  });
  const res: KnowledgeQueryResponse | undefined = mutation.data;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 p-4">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim()) mutation.mutate();
        }}
      >
        <Field label="Test query" htmlFor="kq-query" className="min-w-80 flex-1">
          <Input id="kq-query" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="spindle vibration is high on the milling centre" />
        </Field>
        <Field label="Asset (optional)" htmlFor="kq-asset" className="w-40">
          <Input id="kq-asset" value={assetId} onChange={(e) => setAssetId(e.target.value)} placeholder="CNC-A01" />
        </Field>
        <Button type="submit" variant="primary" icon={<IconSearch size={14} />} loading={mutation.isPending} disabled={!query.trim()}>
          Run query
        </Button>
      </form>
      {mutation.error && <InlineError error={mutation.error} />}
      {res && (
        <section aria-label="Query result" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={res.mode === 'HYBRID' ? 'ok' : 'warn'}>Mode: {res.mode === 'HYBRID' ? 'Hybrid' : 'Keyword only'}</Chip>
            {res.modeReason && (
              <Chip tone="muted" title={REASON_TEXT[res.modeReason]}>
                Reason: {res.modeReason}
                {res.modeDetail ? ` (${res.modeDetail})` : ''}
              </Chip>
            )}
            {res.embeddingModel && <Chip tone="muted">Model: {res.embeddingModel}</Chip>}
            {res.semanticThreshold !== null && <Chip tone="muted">Semantic threshold: {res.semanticThreshold}</Chip>}
            <Chip tone={res.found ? 'ok' : 'crit'}>{res.found ? `${res.results.length} citation(s)` : 'No approved procedure found'}</Chip>
          </div>
          {res.modeReason && <p className="text-[13px] text-graphite-400">{REASON_TEXT[res.modeReason]}</p>}
          {res.queryNormalization && res.queryNormalization.terms.length > 0 && (
            <p className="text-[12px] text-graphite-500" aria-label="How the query was understood">
              Searched as:{' '}
              {res.queryNormalization.terms
                .map((t) => (t.unmapped ? `${t.source} (not recognised)` : t.words.length && t.words.join('') !== t.source ? `${t.source} → ${t.words[0]}` : t.source))
                .join(', ')}
            </p>
          )}
          {!res.found ? (
            <EmptyState title="No approved procedure found" body="Only APPROVED documents are searched. Draft and superseded versions are never returned." />
          ) : (
            <ol className="space-y-2">
              {res.results.map((c, i) => (
                <li key={c.chunkId}>
                  <Panel className="p-3">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-[12px] text-graphite-500 tabular-nums">#{i + 1}</span>
                      <span className="font-mono text-[13px] text-graphite-100">
                        {c.sopCode} v{c.version}
                      </span>
                      <span className="text-[13px] text-graphite-300">{c.headingPath || c.section}</span>
                      <span className="text-[12px] text-graphite-500">{pageLabel(c.page, c.pageEnd)}</span>
                      {c.documentType && <span className="text-[12px] text-graphite-500">{humanize(c.documentType)}</span>}
                    </div>
                    <p className="mt-1 text-[13px] text-graphite-300">{c.excerpt}</p>
                    <p className="mt-1 text-[12px] text-graphite-500 tabular-nums">
                      score {c.score} · keyword {c.keywordScore} · semantic {c.semanticScore ?? 'n/a'}
                    </p>
                  </Panel>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}
