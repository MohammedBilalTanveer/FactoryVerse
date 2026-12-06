import { clsx } from 'clsx';
import { Suspense, lazy, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAssetDetail, useAssetTelemetry, useMaintenanceHistory, useWorkOrders } from '@/hooks/queries';
import { useGuidedNavigation } from '@/hooks/useGuidedNavigation';
import { useAuthStore } from '@/store/authStore';
import { useFactoryStore } from '@/store/factoryStore';
import { TERMINAL_WORK_ORDER_STATUSES } from '@/types/contracts';
import { can } from '@/utils/roles';
import { formatDate, formatDateTime, humanize } from '@/utils/format';
import { ASSET_STATUS_META, PRIORITY_META, WORK_ORDER_STATUS_META } from '@/utils/status';
import { Button, Chip, ErrorState, SectionTitle, SimulatedBadge, Skeleton, SkeletonRows, Tag, focusRing } from '@/components/ui/primitives';
import { IconChevronRight, IconDoc, IconEye, IconNavigate, IconWrench } from '@/components/ui/icons';
import { ReportFaultDialog } from '@/features/maintenance/ReportFaultDialog';
import { SopViewer, type SopTarget } from './SopViewer';
// charts (recharts) load only when an asset drawer is opened
const TelemetryTiles = lazy(() => import('./TelemetryTiles').then((m) => ({ default: m.TelemetryTiles })));

export function AssetDrawer({ assetId }: { assetId: string }) {
  const detail = useAssetDetail(assetId);
  const telemetry = useAssetTelemetry(assetId, '24h');
  const history = useMaintenanceHistory(assetId, 10);
  const workOrders = useWorkOrders({ assetId });
  const role = useAuthStore((s) => s.user?.role);
  const { navigateTo } = useGuidedNavigation();
  const [reporting, setReporting] = useState(false);
  const [sop, setSop] = useState<SopTarget | null>(null);

  if (detail.isPending) {
    return (
      <div className="space-y-3 p-3" role="status" aria-label="Loading asset">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <SkeletonRows rows={5} />
      </div>
    );
  }
  if (detail.isError) {
    return (
      <div className="p-3">
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      </div>
    );
  }
  const a = detail.data;
  const st = ASSET_STATUS_META[a.status];
  const h = a.hierarchy;
  const crumbs = [h.site.name, h.building.name, h.floor.name, h.zone.name, h.productionLine?.name].filter(Boolean) as string[];
  const openWos = (workOrders.data ?? []).filter((w) => !TERMINAL_WORK_ORDER_STATUSES.includes(w.status));
  const metrics = telemetry.data?.latest ?? a.latestTelemetry;

  return (
    <div className="flex min-h-full flex-col gap-4 px-3 pt-3">
      <header>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base leading-tight font-semibold text-graphite-100">{a.name}</h2>
            <p className="mt-0.5 flex items-center gap-2 text-[13px] text-graphite-400">
              <span className="font-mono">{a.assetId}</span>
              <span>·</span>
              <span className="truncate">{a.makeModel}</span>
            </p>
          </div>
          <Chip tone={st.tone} className="mt-0.5">
            {st.label}
          </Chip>
        </div>
        <nav aria-label="Asset hierarchy" className="mt-1.5 flex flex-wrap items-center gap-0.5 text-[12px] text-graphite-400">
          {crumbs.map((c, i) => (
            <span key={`${c}-${i}`} className="flex items-center gap-0.5">
              {i > 0 && <IconChevronRight size={11} className="text-graphite-600" />}
              <span className={i === crumbs.length - 1 ? 'text-graphite-200' : ''}>{c}</span>
            </span>
          ))}
        </nav>
        {a.activeWorkOrder && (
          <p className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-graphite-700 bg-graphite-850 px-2.5 py-1.5 text-[13px]">
            <span className="text-graphite-400">Active work order</span>
            <Link to={`/maintenance?wo=${a.activeWorkOrder.workOrderId}`} className={clsx('font-mono text-accent-400 hover:underline', focusRing)}>
              {a.activeWorkOrder.workOrderNumber ?? a.activeWorkOrder.requestNumber}
            </Link>
            <Chip tone={WORK_ORDER_STATUS_META[a.activeWorkOrder.status].tone}>{WORK_ORDER_STATUS_META[a.activeWorkOrder.status].label}</Chip>
          </p>
        )}
      </header>

      <section aria-labelledby="telemetry-h">
        <SectionTitle right={<SimulatedBadge />}>
          <span id="telemetry-h">Telemetry · last 24 h</span>
        </SectionTitle>
        <div className="mt-1.5">
          {telemetry.isError && <ErrorState compact error={telemetry.error} onRetry={() => void telemetry.refetch()} className="mb-1.5" />}
          {telemetry.isPending && !metrics.length ? <SkeletonRows rows={2} /> : <Suspense fallback={<SkeletonRows rows={2} />}><TelemetryTiles metrics={metrics} series={telemetry.data?.series ?? []} /></Suspense>}
          {telemetry.data?.scenario && <p className="mt-1 text-[11px] text-graphite-400">Simulator scenario: {telemetry.data.scenario}</p>}
        </div>
      </section>

      <section aria-labelledby="wo-h">
        <SectionTitle right={<span className="text-[12px] text-graphite-400 tabular-nums">{openWos.length} open</span>}>
          <span id="wo-h">Open work orders</span>
        </SectionTitle>
        <div className="mt-1.5">
          {workOrders.isPending && <SkeletonRows rows={2} />}
          {workOrders.isError && <ErrorState compact error={workOrders.error} onRetry={() => void workOrders.refetch()} />}
          {workOrders.data && openWos.length === 0 && <p className="text-[13px] text-graphite-400">No open work orders.</p>}
          <ul className="space-y-1">
            {openWos.map((w) => (
              <li key={w.id}>
                <Link
                  to={`/maintenance?wo=${w.id}`}
                  className={clsx('block rounded-md border border-graphite-700 bg-graphite-850 px-2 py-1.5 hover:border-graphite-500', focusRing)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12px] text-graphite-200">{w.workOrderNumber ?? w.requestNumber}</span>
                    <Chip tone={WORK_ORDER_STATUS_META[w.status].tone}>{WORK_ORDER_STATUS_META[w.status].label}</Chip>
                  </div>
                  <p className="mt-0.5 truncate text-[13px] text-graphite-300">{w.symptom}</p>
                  <p className="text-[11px] text-graphite-400">
                    {PRIORITY_META[w.priority].label} priority · {humanize(w.faultCategory)}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="hist-h">
        <SectionTitle>
          <span id="hist-h">Maintenance history</span>
        </SectionTitle>
        <div className="mt-1.5">
          {history.isPending && <SkeletonRows rows={2} />}
          {history.isError && <ErrorState compact error={history.error} onRetry={() => void history.refetch()} />}
          {history.data?.length === 0 && <p className="text-[13px] text-graphite-400">No maintenance records.</p>}
          <ol className="space-y-1.5">
            {history.data?.map((r) => (
              <li key={r.id} className="border-l-2 border-graphite-600 pl-2">
                <p className="flex items-center gap-2 text-[12px] text-graphite-400">
                  <span className="tabular-nums">{formatDate(r.occurredAt)}</span>
                  <span>·</span>
                  <span>{humanize(r.faultCategory)}</span>
                  {r.workOrderNumber && <span className="font-mono">{r.workOrderNumber}</span>}
                </p>
                <p className="text-[13px] text-graphite-200">{r.symptom}</p>
                <p className="text-[12px] text-graphite-400">
                  {r.actionTaken} — {r.technicianName}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section aria-labelledby="sop-h">
        <SectionTitle>
          <span id="sop-h">SOP references</span>
        </SectionTitle>
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {a.sopCodes.length === 0 && <li className="text-[13px] text-graphite-400">No SOPs linked.</li>}
          {a.sopCodes.map((code) => (
            <li key={code}>
              <button
                type="button"
                onClick={() => setSop({ sopCode: code })}
                className={clsx('flex items-center gap-1 rounded-md border border-graphite-600 bg-graphite-850 px-2 py-1 font-mono text-[12px] text-graphite-200 hover:border-accent-600', focusRing)}
              >
                <IconDoc size={12} className="text-accent-400" />
                {code}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <SectionTitle>About</SectionTitle>
        <p className="mt-1 text-[13px] text-graphite-300">{a.description}</p>
        <div className="mt-1 flex flex-wrap gap-1">
          <Tag mono={false}>{humanize(a.equipmentType)}</Tag>
          {a.aliases.slice(0, 6).map((al) => (
            <Tag key={`${al.alias}-${al.languageCode}`} mono={false} className="text-graphite-400">
              “{al.alias}”
            </Tag>
          ))}
        </div>
        {telemetry.data && <p className="mt-1 text-[11px] text-graphite-400">Updated {formatDateTime(metrics[0]?.recordedAt)}</p>}
      </section>

      <div className="sticky bottom-0 z-10 -mx-3 mt-auto flex flex-wrap gap-1.5 border-t border-graphite-700 bg-graphite-900 px-3 py-2.5">
        <Button size="sm" variant="primary" icon={<IconNavigate size={13} />} onClick={() => void navigateTo({ assetId: a.assetId }, a.name)}>
          Navigate
        </Button>
        <Button size="sm" icon={<IconWrench size={13} />} onClick={() => setReporting(true)} disabled={!can(role, 'reportFault')}>
          Report fault
        </Button>
        <Button
          size="sm"
          icon={<IconEye size={13} />}
          onClick={() => {
            useFactoryStore.getState().selectAsset(a.assetId);
            useFactoryStore.getState().setCameraMode('inspect');
          }}
        >
          Inspect
        </Button>
      </div>

      <ReportFaultDialog asset={a} open={reporting} onClose={() => setReporting(false)} />
      <SopViewer target={sop} onClose={() => setSop(null)} />
    </div>
  );
}
