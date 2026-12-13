import { clsx } from 'clsx';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { FaultReportStatus, Priority, WorkOrderStatus } from '@/types/contracts';
import { useAssets, useFaultReports, useWorkOrders } from '@/hooks/queries';
import { formatAge, formatDateTime, humanize } from '@/utils/format';
import { FAULT_REPORT_STATUS_META, PRIORITY_META, WORK_ORDER_STATUS_META } from '@/utils/status';
import { Link } from 'react-router-dom';
import { Chip, EmptyState, ErrorState, IconButton, PageHeader, Select, SkeletonRows, Tabs, filterBarClass, focusRing, rowClass, tdClass, thClass } from '@/components/ui/primitives';
import { IconClipboard, IconClose } from '@/components/ui/icons';
import { WorkOrderDetailPanel } from './WorkOrderDetail';

const WO_STATUSES: WorkOrderStatus[] = ['AWAITING_WORKER_CONFIRMATION', 'PENDING_SUPERVISOR_APPROVAL', 'APPROVED', 'CREATED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED', 'CANCELLED', 'SUPERSEDED'];
const FR_STATUSES: FaultReportStatus[] = ['OPEN', 'LINKED', 'DUPLICATE', 'CANCELLED', 'CLOSED'];
const PRIORITIES: Priority[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

const th = thClass;
const td = tdClass;

function AssetFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const assets = useAssets();
  return (
    <Select aria-label="Filter by asset" value={value} onChange={(e) => onChange(e.target.value)} className="w-56">
      <option value="">All assets</option>
      {assets.data?.map((a) => (
        <option key={a.assetId} value={a.assetId}>
          {a.name} ({a.assetId})
        </option>
      ))}
    </Select>
  );
}

function WorkOrdersTable({ selectedId, onSelect }: { selectedId: string | null; onSelect: (id: string) => void }) {
  const [status, setStatus] = useState<WorkOrderStatus | ''>('');
  const [assetId, setAssetId] = useState('');
  const [priority, setPriority] = useState<Priority | ''>('');
  const [mine, setMine] = useState(false);
  const q = useWorkOrders({ status: status || undefined, assetId: assetId || undefined, mine });
  const rows = useMemo(
    () => (q.data ?? []).filter((w) => !priority || w.priority === priority).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [q.data, priority],
  );
  return (
    <div className="flex h-full flex-col">
      <div className={filterBarClass}>
        <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as WorkOrderStatus | '')} className="w-48">
          <option value="">All statuses</option>
          {WO_STATUSES.map((s) => (
            <option key={s} value={s}>
              {WORK_ORDER_STATUS_META[s].label}
            </option>
          ))}
        </Select>
        <AssetFilter value={assetId} onChange={setAssetId} />
        <Select aria-label="Filter by priority" value={priority} onChange={(e) => setPriority(e.target.value as Priority | '')} className="w-36">
          <option value="">All priorities</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_META[p].label}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-1.5 text-[13px] text-graphite-300">
          <input type="checkbox" className="accent-accent-500" checked={mine} onChange={(e) => setMine(e.target.checked)} />
          Mine only
        </label>
        <span className="ml-auto rounded-full bg-graphite-800 px-2.5 py-0.5 text-[12px] text-graphite-300 tabular-nums">{rows.length} shown</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {q.isPending && <SkeletonRows rows={8} className="p-3" />}
        {q.isError && <ErrorState className="m-3" error={q.error} onRetry={() => void q.refetch()} />}
        {q.data && rows.length === 0 && <EmptyState
            icon={<IconClipboard size={22} />}
            title="No work orders match these filters"
            body="Report a fault from an asset in the Factory World or by voice."
            action={
              <Link to="/" className={clsx('inline-flex h-8 items-center rounded-lg border border-accent-400 bg-accent-400 px-3 text-[13px] font-medium text-graphite-950 hover:bg-accent-500', focusRing)}>
                Open Factory World
              </Link>
            }
          />}
        {rows.length > 0 && (
          <table className="w-full border-collapse text-[14px]" aria-label="Work orders">
            <thead className="sticky top-0">
              <tr className="border-b border-graphite-700">
                <th className={th}>Number</th>
                <th className={th}>Asset</th>
                <th className={th}>Symptom</th>
                <th className={th}>Priority</th>
                <th className={th}>Status</th>
                <th className={th}>Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr
                  key={w.id}
                  aria-current={w.id === selectedId ? 'true' : undefined}
                  className={rowClass(w.id === selectedId)}
                  onClick={() => onSelect(w.id)}
                >
                  <td className={td}>
                    <button type="button" onClick={() => onSelect(w.id)} className={clsx('text-left font-mono', focusRing)}>
                      <span className={w.workOrderNumber ? 'text-graphite-100' : 'text-graphite-400'}>{w.workOrderNumber ?? w.requestNumber}</span>
                    </button>
                    {w.workOrderNumber && <div className="font-mono text-[11px] text-graphite-400">{w.requestNumber}</div>}
                  </td>
                  <td className={td}>
                    <div className="text-graphite-100">{w.assetName}</div>
                    <div className="font-mono text-[11px] text-graphite-400">{w.assetId}</div>
                  </td>
                  <td className={clsx(td, 'max-w-72')}>
                    <div className="line-clamp-2 text-graphite-200">{w.symptom}</div>
                    <div className="text-[11px] text-graphite-400">{humanize(w.faultCategory)}</div>
                  </td>
                  <td className={td}>
                    <Chip tone={PRIORITY_META[w.priority].tone}>{PRIORITY_META[w.priority].label}</Chip>
                  </td>
                  <td className={td}>
                    <Chip tone={WORK_ORDER_STATUS_META[w.status].tone}>{WORK_ORDER_STATUS_META[w.status].label}</Chip>
                  </td>
                  <td className={clsx(td, 'whitespace-nowrap text-graphite-400 tabular-nums')} title={formatDateTime(w.createdAt)}>
                    {formatAge(w.createdAt)} ago
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function FaultReportsTable() {
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get('status') as FaultReportStatus | null;
  const status: FaultReportStatus | '' = rawStatus && FR_STATUSES.includes(rawStatus) ? rawStatus : '';
  const unresolved = params.get('unresolved') === 'true';
  const setUrl = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };
  const setStatus = (v: FaultReportStatus | '') => setUrl({ status: v || null, unresolved: v ? null : params.get('unresolved') });
  const [assetId, setAssetId] = useState('');
  const q = useFaultReports({ status: status || undefined, assetId: assetId || undefined, unresolved: unresolved || undefined });
  const rows = useMemo(() => [...(q.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [q.data]);
  return (
    <div className="flex h-full flex-col">
      <div className={filterBarClass}>
        <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as FaultReportStatus | '')} className="w-40">
          <option value="">All statuses</option>
          {FR_STATUSES.map((s) => (
            <option key={s} value={s}>
              {FAULT_REPORT_STATUS_META[s].label}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-1.5 text-[13px] text-graphite-200">
          <input type="checkbox" checked={unresolved} onChange={(e) => setUrl({ unresolved: e.target.checked ? 'true' : null, status: null })} />
          Unresolved only
        </label>
        <AssetFilter value={assetId} onChange={setAssetId} />
        <span className="ml-auto rounded-full bg-graphite-800 px-2.5 py-0.5 text-[12px] text-graphite-300 tabular-nums">{rows.length} shown</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {q.isPending && <SkeletonRows rows={8} className="p-3" />}
        {q.isError && <ErrorState className="m-3" error={q.error} onRetry={() => void q.refetch()} />}
        {q.data && rows.length === 0 && <EmptyState title="No fault reports" body="Fault reports appear here when someone reports a problem by voice or form." />}
        {rows.length > 0 && (
          <table className="w-full border-collapse text-[14px]" aria-label="Fault reports">
            <thead className="sticky top-0">
              <tr className="border-b border-graphite-700">
                <th className={th}>Report</th>
                <th className={th}>Asset</th>
                <th className={th}>Symptom</th>
                <th className={th}>Status</th>
                <th className={th}>Reported by</th>
                <th className={th}>Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-graphite-800 transition-colors hover:bg-graphite-800/60">
                  <td className={clsx(td, 'font-mono text-graphite-100')}>{r.reportNumber}</td>
                  <td className={td}>
                    <div className="text-graphite-100">{r.assetName}</div>
                    <div className="font-mono text-[11px] text-graphite-400">{r.assetId}</div>
                  </td>
                  <td className={clsx(td, 'max-w-96')}>
                    <div className="text-graphite-200">{r.symptom}</div>
                    <div className="text-[11px] text-graphite-400">
                      {humanize(r.faultCategory)} · {humanize(r.channel)}
                      {r.sourceLanguage && ` · ${r.sourceLanguage}`}
                    </div>
                  </td>
                  <td className={td}>
                    <Chip tone={FAULT_REPORT_STATUS_META[r.status].tone}>{FAULT_REPORT_STATUS_META[r.status].label}</Chip>
                  </td>
                  <td className={clsx(td, 'text-graphite-300')}>{r.reportedBy.displayName}</td>
                  <td className={clsx(td, 'whitespace-nowrap text-graphite-400 tabular-nums')}>{formatDateTime(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function MaintenancePage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as 'work-orders' | 'fault-reports' | null) ?? 'work-orders';
  const woId = params.get('wo');
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };
  const all = useWorkOrders({});
  const wos = all.data ?? [];
  const stats = all.data
    ? [
        { label: 'Total work orders', value: wos.length },
        { label: 'In progress', value: wos.filter((w) => w.status === 'IN_PROGRESS').length, tone: 'info' as const },
        { label: 'Pending approval', value: wos.filter((w) => w.status === 'PENDING_SUPERVISOR_APPROVAL').length, tone: 'warn' as const },
        { label: 'Critical open', value: wos.filter((w) => w.priority === 'CRITICAL' && !['COMPLETED', 'REJECTED', 'CANCELLED', 'SUPERSEDED'].includes(w.status)).length, tone: 'crit' as const },
      ]
    : undefined;
  return (
    <div className="flex h-full flex-col pb-20">
      <PageHeader title="Maintenance" description="Fault reports and work orders. Status changes arrive live from the backend." stats={stats}>
        <Tabs
          label="Maintenance lists"
          className="border-b-0"
          value={tab}
          onChange={(v) => set({ tab: v === 'work-orders' ? null : v })}
          items={[
            { value: 'work-orders', label: 'Work orders' },
            { value: 'fault-reports', label: 'Fault reports' },
          ]}
        />
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">{tab === 'work-orders' ? <WorkOrdersTable selectedId={woId} onSelect={(id) => set({ wo: id })} /> : <FaultReportsTable />}</div>
        {tab === 'work-orders' && woId && (
          <aside aria-label="Work order detail" className="flex w-[440px] shrink-0 flex-col border-l border-graphite-700 bg-graphite-900 shadow-[-12px_0_32px_rgb(0_0_0/0.25)] 2xl:w-[500px]">
            <div className="flex items-center justify-between border-b border-graphite-700 py-1 pr-1 pl-3">
              <h2 className="text-[12px] font-semibold tracking-wider text-graphite-300 uppercase">Work order detail</h2>
              <IconButton label="Close detail" onClick={() => set({ wo: null })}>
                <IconClose size={14} />
              </IconButton>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <WorkOrderDetailPanel key={woId} id={woId} />
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
