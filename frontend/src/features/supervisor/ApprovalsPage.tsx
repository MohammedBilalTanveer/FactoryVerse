import { clsx } from 'clsx';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApprovalHistory, usePendingApprovals } from '@/hooks/queries';
import { useNow } from '@/hooks/useNow';
import { useAuthStore } from '@/store/authStore';
import { can, ROLE_LABEL } from '@/utils/roles';
import { formatAge, formatDateTime, humanize } from '@/utils/format';
import { PRIORITY_META } from '@/utils/status';
import { Chip, EmptyState, ErrorState, PageHeader, SectionTitle, SkeletonRows, Tabs, Tag, focusRing, thClass } from '@/components/ui/primitives';
import { IconShield } from '@/components/ui/icons';
import { AssetTitle } from '@/features/maintenance/EvidenceBlocks';
import { PeopleAndTimes, WorkOrderEvidenceSections } from '@/features/maintenance/WorkOrderDetail';
import { DecisionBox } from './DecisionBox';

function NotPermitted() {
  const role = useAuthStore((s) => s.user?.role);
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="surface fv-fade-in max-w-md rounded-2xl p-7 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-graphite-700 bg-graphite-850 text-accent-400"><IconShield size={24} /></span>
        <h1 className="mt-3 text-lg font-semibold text-graphite-100">Approvals are for supervisors and managers</h1>
        <p className="mt-1 text-[13px] text-graphite-400">
          You are signed in as {role ? ROLE_LABEL[role].toLowerCase() : 'a user'}. Requests that need approval (high priority or part replacement) are reviewed by a
          supervisor; you will see the outcome on your request card and on the asset. Switch to a supervisor demo role from the top bar to review the queue.
        </p>
      </div>
    </div>
  );
}

function History() {
  const h = useApprovalHistory();
  if (h.isPending) return <SkeletonRows rows={6} className="p-3" />;
  if (h.isError) return <ErrorState className="m-3" error={h.error} onRetry={() => void h.refetch()} />;
  if (!h.data.length) return <EmptyState icon={<IconShield size={22} />} title="No decisions yet" body="Approved and rejected requests are recorded here with the approver and reason." />;
  return (
    <table className="w-full border-collapse text-[13px]">
      <thead className="sticky top-0">
        <tr className="border-b border-graphite-700">
          <th className={thClass}>Decision</th>
          <th className={thClass}>Request</th>
          <th className={thClass}>Approver</th>
          <th className={thClass}>Reason</th>
          <th className={thClass}>When</th>
        </tr>
      </thead>
      <tbody>
        {h.data.map((a) => (
          <tr key={a.id} className="border-b border-graphite-800 transition-colors hover:bg-graphite-800/60">
            <td className="px-3 py-3">
              <Chip tone={a.decision === 'APPROVED' ? 'ok' : 'crit'}>{humanize(a.decision)}</Chip>
            </td>
            <td className="px-3 py-3 font-mono">
              <Link className="text-accent-400 hover:underline" to={`/maintenance?wo=${a.workOrderId}`}>
                {a.workOrder?.workOrderNumber ?? a.workOrder?.requestNumber ?? a.workOrderId.slice(0, 8)}
              </Link>
            </td>
            <td className="px-3 py-3 text-graphite-200">{a.approver.displayName}</td>
            <td className="px-3 py-3 text-graphite-300">{a.reason ?? '—'}</td>
            <td className="px-3 py-3 whitespace-nowrap text-graphite-400 tabular-nums">{formatDateTime(a.createdAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Queue() {
  const pending = usePendingApprovals();
  const [selected, setSelected] = useState<string | null>(null);
  const now = useNow(30_000);
  if (pending.isPending) return <SkeletonRows rows={6} className="p-3" />;
  if (pending.isError) return <ErrorState className="m-3" error={pending.error} onRetry={() => void pending.refetch()} />;
  const list = pending.data; // backend returns oldest first; events keep that order
  if (!list.length) return <EmptyState icon={<IconShield size={22} />} title="No requests waiting for approval" body="New requests appear here live when a worker confirms a high-priority or part-replacement proposal." />;
  const current = list.find((w) => w.id === selected) ?? list[0];
  return (
    <div className="flex h-full min-h-0">
      <ul aria-label="Pending approvals, oldest first" className="w-[360px] shrink-0 overflow-y-auto border-r border-graphite-700">
        {list.map((w) => {
          const active = w.id === current.id;
          return (
            <li key={w.id}>
              <button
                type="button"
                aria-current={active ? 'true' : undefined}
                onClick={() => setSelected(w.id)}
                className={clsx('w-full border-b border-graphite-800 px-4 py-3 text-left transition-colors', focusRing, active ? 'bg-accent-500/10 shadow-[inset_2px_0_0_var(--color-accent-500)]' : 'hover:bg-graphite-800/60')}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px] text-graphite-300">{w.requestNumber}</span>
                  <span className="text-[12px] text-graphite-400 tabular-nums" title={formatDateTime(w.createdAt)}>
                    waiting {formatAge(w.confirmedAt ?? w.createdAt, now)}
                  </span>
                </div>
                <AssetTitle name={w.assetName} tag={w.assetId} className="mt-0.5" />
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <Chip tone={PRIORITY_META[w.priority].tone}>{PRIORITY_META[w.priority].label}</Chip>
                  <Tag mono={false}>{humanize(w.faultCategory)}</Tag>
                  {w.evidence.repeatIncident && <Chip tone="warn">Repeat</Chip>}
                </div>
                <p className="mt-1 truncate text-[12px] text-graphite-400">by {w.createdBy.displayName}</p>
              </button>
            </li>
          );
        })}
      </ul>
      <section aria-label={`Review ${current.requestNumber}`} className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 p-4 xl:grid-cols-[1fr_300px]">
          <div className="min-w-0 space-y-4">
            <header>
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag>{current.requestNumber}</Tag>
                <Chip tone="warn">Pending approval</Chip>
                {current.evidence.repeatIncident && <Chip tone="warn">Repeat incident</Chip>}
              </div>
              <Link to={`/assets/${encodeURIComponent(current.assetId)}`} className="mt-1 block hover:underline">
                <AssetTitle name={current.assetName} tag={current.assetId} />
              </Link>
            </header>
            <WorkOrderEvidenceSections wo={current} />
          </div>
          <div className="space-y-4">
            <div className="xl:sticky xl:top-0">
              <DecisionBox key={current.id} wo={current} onDecided={() => setSelected(null)} />
            </div>
            <section>
              <SectionTitle>Requester & session</SectionTitle>
              <div className="mt-1">
                <PeopleAndTimes wo={current} />
              </div>
            </section>
          </div>
        </div>
      </section>
    </div>
  );
}

export function ApprovalsPage() {
  const role = useAuthStore((s) => s.user?.role);
  const [tab, setTab] = useState<'queue' | 'history'>('queue');
  const pending = usePendingApprovals();
  if (!can(role, 'approve')) return <NotPermitted />;
  const list = pending.data;
  const stats = list
    ? [
        { label: 'Pending', value: list.length, tone: list.length ? ('warn' as const) : ('default' as const) },
        { label: 'Critical / high', value: list.filter((w) => w.priority === 'CRITICAL' || w.priority === 'HIGH').length, tone: 'crit' as const },
        { label: 'Repeat incidents', value: list.filter((w) => w.evidence.repeatIncident).length },
      ]
    : undefined;
  return (
    <div className="flex h-full flex-col pb-20">
      <PageHeader title="Supervisor approvals" description="Oldest first. Approving commits the work order and assigns its number in the same backend transaction." stats={stats}>
        <Tabs
          label="Approvals views"
          className="border-b-0"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'queue', label: `Pending${pending.data ? ` (${pending.data.length})` : ''}` },
            { value: 'history', label: 'Decision history' },
          ]}
        />
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">{tab === 'queue' ? <Queue /> : <History />}</div>
    </div>
  );
}
