import { useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { IconDoc } from '@/components/ui/icons';
import { Button, EmptyState, ErrorState, Input, PageHeader, Select, SkeletonRows, Tabs, filterBarClass, rowClass, tdClass, thClass } from '@/components/ui/primitives';
import { useAuthStore } from '@/store/authStore';
import { humanize } from '@/utils/format';
import { DocumentDetail, IngestionChip, StatusChip } from './DocumentDetail';
import { TestQueryPanel } from './TestQueryPanel';
import { UploadDialog } from './UploadDialog';
import { EQUIPMENT_TYPES, canManageKnowledge, knowledgeLibraryApi, type DocFilter } from './api';

const STATUSES = ['UPLOADED', 'PROCESSING', 'NEEDS_REVIEW', 'APPROVED', 'SUPERSEDED', 'ARCHIVED', 'DRAFT'];

/** Knowledge Library (route `/knowledge`, registered by the app shell). */
export function KnowledgePage() {
  const role = useAuthStore((s) => s.user?.role);
  const manage = canManageKnowledge(role);
  const [tab, setTab] = useState<'documents' | 'query'>('documents');
  const [status, setStatus] = useState('');
  const [equipmentType, setEquipmentType] = useState('');
  const [q, setQ] = useState('');
  const deferredQ = useDeferredValue(q);
  const [selected, setSelected] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);

  const filter: DocFilter = { ...(manage && status && { status }), ...(equipmentType && { equipmentType }), ...(deferredQ.trim() && { q: deferredQ.trim() }) };
  const list = useQuery({ queryKey: ['knowledge', 'list', filter], queryFn: () => knowledgeLibraryApi.list(filter) });
  const docs = list.data ?? [];
  const count = (s: string) => docs.filter((d) => d.status === s).length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Knowledge Library"
        description="SOPs, manuals and guides the agent may cite. Only approved documents are searchable evidence."
        actions={
          manage ? (
            <Button variant="primary" onClick={() => setUploadOpen(true)}>
              Upload document
            </Button>
          ) : undefined
        }
        stats={
          list.data
            ? [
                { label: 'Documents', value: docs.length },
                { label: 'Approved', value: count('APPROVED'), tone: 'ok' },
                ...(manage ? [{ label: 'Needs review', value: count('NEEDS_REVIEW'), tone: 'warn' as const }, { label: 'Failed ingestion', value: docs.filter((d) => d.ingestionStatus === 'FAILED').length, tone: 'crit' as const }] : []),
              ]
            : undefined
        }
      >
        <Tabs
          label="Knowledge sections"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'documents', label: 'Documents' },
            { value: 'query', label: 'Test query' },
          ]}
        />
      </PageHeader>

      {tab === 'query' ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <TestQueryPanel />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className={filterBarClass}>
              <Input aria-label="Search documents" placeholder="Search title, code or manufacturer" value={q} onChange={(e) => setQ(e.target.value)} className="w-72" />
              {manage && (
                <Select aria-label="Status filter" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
                  <option value="">All statuses</option>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {humanize(s)}
                    </option>
                  ))}
                </Select>
              )}
              <Select aria-label="Equipment type filter" value={equipmentType} onChange={(e) => setEquipmentType(e.target.value)} className="w-52">
                <option value="">All equipment</option>
                {EQUIPMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {humanize(t)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              {list.isPending && <SkeletonRows rows={6} className="p-4" />}
              {list.error && <ErrorState error={list.error} onRetry={() => void list.refetch()} />}
              {list.data && docs.length === 0 && <EmptyState icon={<IconDoc size={20} />} title="No documents match" body={manage ? 'Upload a PDF, DOCX or Markdown document to get started.' : 'No approved documents match these filters.'} />}
              {docs.length > 0 && (
                <table className="w-full text-[14px]">
                  <thead className="sticky top-0 bg-graphite-900">
                    <tr>
                      <th className={thClass}>Document</th>
                      <th className={thClass}>Version</th>
                      <th className={thClass}>Type</th>
                      <th className={thClass}>Status</th>
                      <th className={thClass}>Chunks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {docs.map((d) => (
                      <tr key={d.id} className={rowClass(d.id === selected)} onClick={() => setSelected(d.id)}>
                        <td className={tdClass}>
                          <button type="button" className="text-left" onClick={() => setSelected(d.id)} aria-label={`Open ${d.sopCode} version ${d.version}`}>
                            <span className="block font-mono text-[12px] text-graphite-400">{d.sopCode}</span>
                            <span className="text-graphite-100">{d.title}</span>
                          </button>
                        </td>
                        <td className={`${tdClass} font-mono text-[13px]`}>{d.version}</td>
                        <td className={`${tdClass} text-graphite-300`}>{humanize(d.documentType)}</td>
                        <td className={tdClass}>
                          <div className="flex flex-wrap gap-1.5">
                            <StatusChip status={d.status} />
                            {d.ingestionStatus !== 'SUCCEEDED' && <IngestionChip status={d.ingestionStatus} />}
                          </div>
                        </td>
                        <td className={`${tdClass} tabular-nums text-graphite-300`}>{d.chunkCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
          {selected && <DocumentDetail id={selected} onClose={() => setSelected(null)} />}
        </div>
      )}
      {manage && <UploadDialog open={uploadOpen} onClose={() => setUploadOpen(false)} onUploaded={(d) => setSelected(d.id)} />}
    </div>
  );
}
