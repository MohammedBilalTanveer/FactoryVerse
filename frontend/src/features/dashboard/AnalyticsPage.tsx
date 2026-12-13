/** Operations analytics (GET /api/analytics/overview). Every figure is SIMULATED and labelled so. */
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ReactNode } from 'react';
import { useAnalytics } from '@/hooks/queries';
import type { AssetStatus, WorkOrderStatus } from '@/types/contracts';
import { formatDate, formatDateTime, formatNumber, humanize } from '@/utils/format';
import { ASSET_STATUS_META, TONE_HEX, WORK_ORDER_STATUS_META } from '@/utils/status';
import { ErrorState, PageHeader, Panel, SimulatedBadge, Skeleton } from '@/components/ui/primitives';
import { IconShield } from '@/components/ui/icons';
import { useAuthStore } from '@/store/authStore';
import { can, ROLE_LABEL } from '@/utils/roles';

function NotPermitted() {
  const role = useAuthStore((s) => s.user?.role);
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="surface fv-fade-in max-w-md rounded-2xl p-7 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-graphite-700 bg-graphite-850 text-accent-400"><IconShield size={24} /></span>
        <h1 className="mt-3 text-lg font-semibold text-graphite-100">Operations analytics are for managers</h1>
        <p className="mt-1 text-[13px] text-graphite-400">
          You are signed in as {role ? ROLE_LABEL[role].toLowerCase() : 'a user'}. Switch to the manager demo role from the top bar to see plant-wide analytics.
        </p>
      </div>
    </div>
  );
}

const AXIS = { stroke: '#4a5566', tick: { fill: '#b4bfcd', fontSize: 12 }, tickLine: false };
const GRID = <CartesianGrid stroke="#262e3a" vertical={false} />;
const TOOLTIP = {
  contentStyle: { background: '#151a22', border: '1px solid #343e4d', borderRadius: 8, fontSize: 13, boxShadow: '0 8px 24px rgba(0,0,0,0.4)' },
  labelStyle: { color: '#e4e8ee' },
  itemStyle: { color: '#c3cad4' },
  cursor: { fill: 'rgba(152,163,179,0.08)' },
};
/** Two-series palette validated for the dark surface (dataviz reference dark slots 1 and 2). */
const SERIES = { reported: '#338ced', completed: '#e76624' };
const SINGLE = '#22b8cf';

function Kpi({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <Panel className="px-4 py-3">
      <p className="text-[13px] text-graphite-400">{label}</p>
      <p className="mt-1 text-3xl leading-9 font-semibold tracking-tight text-graphite-100 tabular-nums">{value}</p>
      {note && <p className="mt-0.5 text-[12px] text-graphite-400">{note}</p>}
    </Panel>
  );
}

/** The same figures as the chart, as a table for screen readers (the chart itself is hidden from them). */
export interface ChartTable {
  columns: string[];
  rows: (string | number)[][];
}

function ChartPanel({ title, children, footer, table }: { title: string; children: ReactNode; footer?: ReactNode; table?: ChartTable }) {
  return (
    <Panel className="flex flex-col p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[14px] font-semibold text-graphite-100">{title}</h2>
        <SimulatedBadge label="SIMULATED DATA" />
      </div>
      <div className="h-56" aria-hidden={table ? 'true' : undefined}>
        {children}
      </div>
      {table && (
        <table className="sr-only">
          <caption>{title} (simulated data)</caption>
          <thead>
            <tr>
              {table.columns.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r) => (
              <tr key={String(r[0])}>
                {r.map((cell, i) =>
                  i === 0 ? (
                    <th key={i} scope="row">
                      {cell}
                    </th>
                  ) : (
                    <td key={i}>{cell}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {footer && <div className="mt-2 text-[12px] text-graphite-400">{footer}</div>}
    </Panel>
  );
}

const ASSET_ORDER: AssetStatus[] = ['OPERATIONAL', 'WARNING', 'FAULT', 'UNDER_MAINTENANCE', 'OFFLINE'];
const WO_ORDER: WorkOrderStatus[] = ['AWAITING_WORKER_CONFIRMATION', 'PENDING_SUPERVISOR_APPROVAL', 'APPROVED', 'CREATED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED', 'CANCELLED', 'SUPERSEDED'];

export function AnalyticsPage() {
  const allowed = can(useAuthStore((s) => s.user?.role), 'viewAnalytics');
  return allowed ? <AnalyticsContent /> : <NotPermitted />;
}

function AnalyticsContent() {
  const q = useAnalytics();
  return (
    <div className="h-full overflow-y-auto pb-24">
      <div className="mx-auto max-w-7xl space-y-4 p-4">
        <div className="-mx-4 -mt-4 mb-1">
          <PageHeader
            title="Operations analytics"
            description="Simulated data. Telemetry comes from a simulator and history from seeded records; these figures are not measurements of a real plant."
            actions={<SimulatedBadge label="SIMULATED DATA" className="h-7 text-[12px]" />}
          />
        </div>

        {q.isError && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
        {q.isPending && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-20" />
            ))}
            <Skeleton className="col-span-2 h-64" />
            <Skeleton className="col-span-2 h-64" />
          </div>
        )}
        {q.data && (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi label="Assets" value={q.data.assets.total} note={`${q.data.assets.byStatus.WARNING ?? 0} warning · ${q.data.assets.byStatus.FAULT ?? 0} fault`} />
              <Kpi label="Open fault reports" value={q.data.openFaultReports} />
              <Kpi label="Pending approvals" value={q.data.pendingApprovals} />
              <Kpi label="MTTR (simulated)" value={q.data.mttrHoursSimulated !== null ? `${formatNumber(q.data.mttrHoursSimulated, 1)} h` : '—'} note="Mean time to repair from seeded history" />
            </div>
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <ChartPanel title="Assets by status" table={{ columns: ['Status', 'Assets'], rows: ASSET_ORDER.map((s) => [ASSET_STATUS_META[s].label, q.data.assets.byStatus[s] ?? 0]) }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart accessibilityLayer={false} data={ASSET_ORDER.map((s) => ({ name: ASSET_STATUS_META[s].label, value: q.data.assets.byStatus[s] ?? 0, s }))} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
                    {GRID}
                    <XAxis dataKey="name" {...AXIS} interval={0} />
                    <YAxis allowDecimals={false} {...AXIS} />
                    <Tooltip {...TOOLTIP} />
                    <Bar dataKey="value" name="Assets" radius={[4, 4, 0, 0]} maxBarSize={44}>
                      {ASSET_ORDER.map((s) => (
                        <Cell key={s} fill={TONE_HEX[ASSET_STATUS_META[s].tone]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </ChartPanel>
              <ChartPanel title="Work orders by status" table={{ columns: ['Status', 'Work orders'], rows: WO_ORDER.map((s) => [WORK_ORDER_STATUS_META[s].label, q.data.workOrdersByStatus[s] ?? 0]) }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    accessibilityLayer={false}
                    layout="vertical"
                    data={WO_ORDER.map((s) => ({ name: WORK_ORDER_STATUS_META[s].label, value: q.data.workOrdersByStatus[s] ?? 0 }))}
                    margin={{ top: 0, right: 16, bottom: 0, left: 40 }}
                  >
                    <CartesianGrid stroke="#262e3a" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} {...AXIS} />
                    <YAxis type="category" dataKey="name" {...AXIS} width={120} interval={0} />
                    <Tooltip {...TOOLTIP} />
                    <Bar dataKey="value" name="Work orders" fill={SINGLE} radius={[0, 4, 4, 0]} maxBarSize={14} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartPanel>
              <ChartPanel title="Fault categories" table={q.data.faultCategoryCounts.length ? { columns: ['Category', 'Faults'], rows: [...q.data.faultCategoryCounts].sort((a, b) => b.count - a.count).map((f) => [humanize(f.faultCategory), f.count]) } : undefined}>
                {q.data.faultCategoryCounts.length === 0 ? (
                  <p className="flex h-full items-center justify-center text-[14px] text-graphite-400">No faults recorded.</p>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      accessibilityLayer={false}
                      layout="vertical" // nine category names do not fit side by side
                      data={[...q.data.faultCategoryCounts].sort((a, b) => b.count - a.count).map((f) => ({ name: humanize(f.faultCategory), value: f.count }))}
                      margin={{ top: 0, right: 16, bottom: 0, left: 40 }}
                    >
                      <CartesianGrid stroke="#262e3a" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} {...AXIS} />
                      <YAxis type="category" dataKey="name" {...AXIS} width={120} interval={0} />
                      <Tooltip {...TOOLTIP} />
                      <Bar dataKey="value" name="Faults" fill={SINGLE} radius={[0, 4, 4, 0]} maxBarSize={14} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </ChartPanel>
              <ChartPanel title="Maintenance trend · last 14 days" table={{ columns: ['Date', 'Reported', 'Completed'], rows: q.data.maintenanceTrend.map((d) => [formatDate(d.date), d.reported, d.completed]) }} footer="Reported = fault reports and work orders opened; completed = maintenance records closed.">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart accessibilityLayer={false} data={q.data.maintenanceTrend.map((d) => ({ ...d, label: formatDate(d.date) }))} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
                    {GRID}
                    <XAxis dataKey="label" {...AXIS} minTickGap={16} />
                    <YAxis allowDecimals={false} {...AXIS} />
                    <Tooltip {...TOOLTIP} cursor={{ stroke: '#4a5566' }} />
                    <Legend wrapperStyle={{ fontSize: 11, color: '#c3cad4' }} iconType="plainline" />
                    <Line type="linear" dataKey="reported" name="Reported" stroke={SERIES.reported} strokeWidth={2} dot={{ r: 2.5 }} activeDot={{ r: 4 }} isAnimationActive={false} />
                    <Line type="linear" dataKey="completed" name="Completed" stroke={SERIES.completed} strokeWidth={2} strokeDasharray="5 3" dot={{ r: 2.5 }} activeDot={{ r: 4 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </ChartPanel>
            </div>
            <p className="text-[12px] text-graphite-400">Generated {formatDateTime(q.data.generatedAt)} · refreshes every minute and on new events.</p>
          </>
        )}
      </div>
    </div>
  );
}
