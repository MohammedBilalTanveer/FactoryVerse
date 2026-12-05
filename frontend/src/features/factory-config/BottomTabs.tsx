import { Suspense, lazy, useMemo, useState } from 'react';
import { clsx } from 'clsx';
import type { Asset, LayoutFinding, LayoutRevision, LayoutValidationResult } from '@/types/contracts';
import { Button, Chip, EmptyState, ErrorState, SkeletonRows, Tabs } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { toast } from '@/store/toastStore';
import { errorMessage } from '@/services/apiClient';
import { NavigationTab } from './NavigationTab';
import { newIdempotencyKey, useInvalidateLayout, useRollback, useVersions } from './api';
import type { DraftDoc, Ref } from './model';
import { useStudio } from './studio';

export type BottomTab = 'validation' | 'navigation' | 'preview' | 'history';

const FactoryWorld = lazy(() => import('@/scene/FactoryWorld').then((m) => ({ default: m.FactoryWorld })));

const OBJ_TYPE: Record<string, Ref['type']> = { space: 'space', asset: 'asset', wall: 'wall', floor: 'floor', building: 'building', structuralelement: 'element', element: 'element', structural_element: 'element', zone: 'zone', navnode: 'node', navedge: 'edge' };

export function findingRef(f: LayoutFinding): Ref | null {
  if (!f.objectId) return null;
  const t = OBJ_TYPE[f.objectType.toLowerCase().replace(/[\s-]/g, '')] ?? OBJ_TYPE[f.objectType.toLowerCase()];
  return t ? { type: t, id: f.objectId } : null;
}

/** Floor an object lives on (for switching the canvas to it). */
export function floorOfRef(doc: DraftDoc, r: Ref): string | undefined {
  if (r.type === 'space') return (doc.spaces ?? []).find((s) => s.id === r.id)?.floorId;
  if (r.type === 'asset') return doc.assetPlacements.find((a) => a.assetId === r.id)?.floorId;
  if (r.type === 'wall') return [...doc.walls.exterior, ...doc.walls.interior].find((w) => w.id === r.id)?.floorId;
  if (r.type === 'element') return (doc.structuralElements ?? []).find((e) => e.id === r.id)?.baseFloorId;
  if (r.type === 'floor') return r.id;
  if (r.type === 'node') return (doc.navNodes ?? []).find((n) => n.id === r.id)?.floorId ?? undefined;
  if (r.type === 'edge') { const e = (doc.navEdges ?? []).find((x) => `${x.from}->${x.to}` === r.id); return (doc.navNodes ?? []).find((n) => n.id === e?.from)?.floorId ?? (doc.navNodes ?? []).find((n) => n.id === e?.to)?.floorId ?? undefined; }
  return undefined;
}

function FindingRow({ f }: { f: LayoutFinding }) {
  const { doc, dispatch, setFloorId, setHighlight, state } = useStudio();
  const ref = findingRef(f);
  const go = () => {
    if (!ref) return;
    const fl = f.floorId ?? floorOfRef(doc, ref);
    if (fl) setFloorId(fl);
    dispatch({ type: 'select', refs: [ref] });
    setHighlight(ref);
  };
  const active = ref && state.selection.some((s) => s.type === ref.type && s.id === ref.id);
  return (
    <li>
      <button
        type="button"
        onClick={go}
        onMouseEnter={() => ref && setHighlight(ref)}
        onMouseLeave={() => setHighlight(null)}
        className={clsx('flex w-full items-start gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-graphite-800', active && 'bg-graphite-800')}
      >
        <Chip tone={f.severity === 'ERROR' ? 'crit' : 'warn'}>{f.severity}</Chip>
        <span className="font-mono text-[12px] text-graphite-400">{f.code}</span>
        <span className="min-w-0 flex-1 text-graphite-100">{f.message}</span>
        {f.objectId && <span className="shrink-0 font-mono text-[12px] text-accent-400">{f.objectId}</span>}
      </button>
    </li>
  );
}

export function ValidationTab({ result, stale, busy }: { result: LayoutValidationResult | null; stale: boolean; busy: boolean }) {
  if (busy) return <SkeletonRows rows={3} className="p-3" />;
  if (!result) return <EmptyState title="Not validated yet" body="Press Validate to run the server checks on the saved draft." />;
  const all = [...result.errors, ...result.warnings];
  return (
    <div className="p-2">
      <div className="mb-2 flex items-center gap-2 px-2 text-[13px]">
        <Chip tone={result.valid ? 'ok' : 'crit'}>{result.valid ? 'VALID' : 'BLOCKED'}</Chip>
        <span className="text-graphite-300">{result.errors.length} error(s) · {result.warnings.length} warning(s)</span>
        {stale && <span className="text-status-warn">Draft changed since this check, validate again.</span>}
      </div>
      {all.length === 0 ? <p className="px-2 text-[13px] text-graphite-400">No findings.</p> : <ul aria-label="Validation findings">{all.map((f, i) => <FindingRow key={`${f.code}-${f.objectId}-${i}`} f={f} />)}</ul>}
    </div>
  );
}

/** Draft placements → scene assets (read-only preview). */
export function previewAssets(doc: DraftDoc): Asset[] {
  return doc.assetPlacements
    .filter((a) => a.lifecycleStatus !== 'RETIRED')
    .map((a) => ({
      assetId: a.assetId,
      name: a.name,
      equipmentType: a.equipmentType as Asset['equipmentType'],
      zoneId: a.zoneId,
      zoneName: doc.zones.find((z) => z.id === a.zoneId)?.name ?? a.zoneId,
      productionLineId: a.productionLineId,
      description: a.description ?? '',
      makeModel: a.makeModel ?? '',
      position: a.position,
      rotation: { x: 0, y: a.rotationYDeg, z: 0 },
      footprint: a.footprint,
      modelKey: a.modelKey,
      interactionRadius: a.interactionRadius,
      navNodeId: a.navNodeId ?? '',
      viewPosition: { x: a.position.x, y: a.position.y + 1.7, z: a.position.z + a.footprint.depth / 2 + 2 },
      status: 'OPERATIONAL',
      openWorkOrderCount: 0,
      activeWorkOrder: null,
      aliases: a.aliases,
      sopCodes: a.sopCodes,
      floorId: a.floorId,
      spaceId: a.spaceId,
      lifecycleStatus: a.lifecycleStatus,
    }));
}

export function PreviewTab() {
  const { doc, buildingId, state, dispatch } = useStudio();
  const assets = useMemo(() => previewAssets(doc), [doc]);
  const sel = state.selection.find((s) => s.type === 'asset')?.id ?? null;
  return (
    <div className="h-full min-h-[240px]" data-testid="preview-3d">
      <Suspense fallback={<div className="p-3 text-[13px] text-graphite-400">Loading 3-D preview…</div>}>
        <FactoryWorld
          layout={doc}
          assets={assets}
          selectedAssetId={sel}
          cameraMode="overview"
          navigation={null}
          quality="low"
          floorView={{ buildingId, floorId: 'ALL', mode: 'NORMAL' }}
          onSelectAsset={(id) => dispatch({ type: 'select', refs: id ? [{ type: 'asset', id }] : [] })}
        />
      </Suspense>
    </div>
  );
}

export function HistoryTab() {
  const { readOnly } = useStudio();
  const q = useVersions();
  const rollback = useRollback();
  const invalidate = useInvalidateLayout();
  const [target, setTarget] = useState<LayoutRevision | null>(null);
  const [key, setKey] = useState('');
  if (q.isLoading) return <SkeletonRows rows={3} className="p-3" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />;
  const rows = [...(q.data ?? [])].sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
  const latest = rows.find((r) => r.status === 'PUBLISHED');
  return (
    <div className="p-2">
      {rows.length === 0 ? <EmptyState title="No revisions yet" /> : (
        <table className="w-full text-[13px]" aria-label="Revision history">
          <thead><tr className="text-left text-graphite-400"><th className="px-2 py-1">Rev</th><th>Status</th><th>Published</th><th>By</th><th>Summary</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-graphite-800">
                <td className="px-2 py-1.5 font-mono">r{r.number ?? '—'}</td>
                <td><Chip tone={r.id === latest?.id ? 'ok' : 'muted'}>{r.id === latest?.id ? 'CURRENT' : r.status}</Chip></td>
                <td className="text-graphite-300">{r.publishedAt ? new Date(r.publishedAt).toLocaleString() : '—'}</td>
                <td className="text-graphite-300">{r.publishedBy?.displayName ?? '—'}</td>
                <td className="max-w-xs truncate text-graphite-200" title={r.changeSummary}>{r.changeSummary ?? ''}</td>
                <td className="text-right">
                  {!readOnly && r.id !== latest?.id && r.number != null && (
                    <Button size="sm" onClick={() => { setKey(newIdempotencyKey()); setTarget(r); rollback.reset(); }}>Roll back…</Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ConfirmDialog
        open={!!target}
        onClose={() => setTarget(null)}
        title={`Roll back to r${target?.number}?`}
        confirmLabel="Roll back"
        danger
        loading={rollback.isPending}
        error={rollback.error ? <p role="alert" className="text-status-crit">{errorMessage(rollback.error)}</p> : undefined}
        body={<p>This publishes a new revision with the content of r{target?.number}. Machines added since then that have history are kept but retired. History is never rewritten.</p>}
        onConfirm={() =>
          target &&
          rollback.mutate(
            { toRevisionId: target.id, changeSummary: `Rollback to r${target.number}`, key },
            {
              onSuccess: (res) => {
                toast({ tone: 'ok', title: `Rolled back · now r${res.revisionNumber}` });
                setTarget(null);
                invalidate();
              },
            },
          )
        }
      />
    </div>
  );
}

export function BottomTabs({ tab, onTab, result, stale, busy }: { tab: BottomTab; onTab: (t: BottomTab) => void; result: LayoutValidationResult | null; stale: boolean; busy: boolean }) {
  const count = result ? result.errors.length + result.warnings.length : 0;
  return (
    <section aria-label="Details" className="flex h-64 shrink-0 flex-col border-t border-graphite-700 bg-graphite-900">
      <Tabs<BottomTab>
        label="Bottom panel"
        value={tab}
        onChange={onTab}
        items={[
          { value: 'validation', label: `Validation${result ? ` (${count})` : ''}` },
          { value: 'navigation', label: 'Navigation' },
          { value: 'preview', label: '3-D preview' },
          { value: 'history', label: 'History' },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto" role="tabpanel">
        {tab === 'validation' && <ValidationTab result={result} stale={stale} busy={busy} />}
        {tab === 'navigation' && <NavigationTab />}
        {tab === 'preview' && <PreviewTab />}
        {tab === 'history' && <HistoryTab />}
      </div>
    </section>
  );
}
