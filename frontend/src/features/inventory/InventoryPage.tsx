import { clsx } from 'clsx';
import { useDeferredValue, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SparePart, StockStatus } from '@/types/contracts';
import { useAssets, useParts } from '@/hooks/queries';
import { formatCurrency, humanize } from '@/utils/format';
import { STOCK_META, TONE_TEXT } from '@/utils/status';
import { Chip, EmptyState, ErrorState, IconButton, Input, PageHeader, SectionTitle, Select, SkeletonRows, Tag, filterBarClass, focusRing, rowClass, thClass } from '@/components/ui/primitives';
import { IconBox, IconClose, IconSearch } from '@/components/ui/icons';

function PartDetail({ part, all, onSelect, onClose }: { part: SparePart; all: SparePart[]; onSelect: (pn: string) => void; onClose: () => void }) {
  const assets = useAssets();
  const st = STOCK_META[part.stockStatus];
  const alternatives = part.approvedAlternatives.map((pn) => all.find((p) => p.partNumber === pn) ?? pn);
  return (
    <aside aria-label={`Part ${part.partNumber}`} className="flex w-[400px] shrink-0 flex-col border-l border-graphite-700 bg-graphite-900 shadow-[-12px_0_32px_rgb(0_0_0/0.25)]">
      <div className="flex items-center justify-between border-b border-graphite-700 py-1 pr-1 pl-3">
        <h2 className="font-mono text-[13px] text-graphite-200">{part.partNumber}</h2>
        <IconButton label="Close part detail" onClick={onClose}>
          <IconClose size={14} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        <div>
          <h3 className="text-sm font-semibold text-graphite-100">{part.name}</h3>
          <p className="mt-0.5 text-[13px] text-graphite-400">{part.description}</p>
          <div className="mt-2 flex items-center gap-2">
            <Chip tone={st.tone}>{st.label}</Chip>
            <span className="text-[13px] text-graphite-300 tabular-nums">
              {part.quantityAvailable} available · {part.quantityOnHand} on hand · {part.quantityReserved} reserved ({part.unit})
            </span>
          </div>
        </div>
        <section>
          <SectionTitle>Location</SectionTitle>
          <p className="mt-1 font-mono text-[13px] text-graphite-100">{part.location.label}</p>
          <p className="text-[12px] text-graphite-400">
            {part.location.warehouse} · rack {part.location.rack} · shelf {part.location.shelf} · bin {part.location.bin}
          </p>
        </section>
        <section>
          <SectionTitle>Compatible equipment</SectionTitle>
          <div className="mt-1 flex flex-wrap gap-1">
            {part.compatibleEquipmentTypes.map((t) => (
              <Tag key={t} mono={false}>
                {humanize(t)}
              </Tag>
            ))}
          </div>
          {part.compatibleAssetIds.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-[13px]">
              {part.compatibleAssetIds.map((id) => {
                const a = assets.data?.find((x) => x.assetId === id);
                return (
                  <li key={id}>
                    <Link to={`/assets/${encodeURIComponent(id)}`} className="text-accent-400 hover:underline">
                      {a?.name ?? id}
                    </Link>{' '}
                    <span className="font-mono text-[12px] text-graphite-400">{id}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section>
          <SectionTitle>Fault categories</SectionTitle>
          <div className="mt-1 flex flex-wrap gap-1">
            {part.faultCategories.map((c) => (
              <Tag key={c} mono={false}>
                {humanize(c)}
              </Tag>
            ))}
          </div>
        </section>
        <section>
          <SectionTitle>Approved alternatives</SectionTitle>
          {alternatives.length === 0 ? (
            <p className="mt-1 text-[13px] text-graphite-400">None configured. Alternatives are never inferred.</p>
          ) : (
            <ul className="mt-1 space-y-1">
              {alternatives.map((alt) =>
                typeof alt === 'string' ? (
                  <li key={alt} className="font-mono text-[13px] text-graphite-300">
                    {alt}
                  </li>
                ) : (
                  <li key={alt.partNumber}>
                    <button
                      type="button"
                      onClick={() => onSelect(alt.partNumber)}
                      className={clsx('w-full rounded-md border border-graphite-700 bg-graphite-850 px-2 py-1 text-left text-[13px] hover:border-graphite-500', focusRing)}
                    >
                      <span className="font-mono text-graphite-200">{alt.partNumber}</span> {alt.name} ·{' '}
                      <span className={TONE_TEXT[STOCK_META[alt.stockStatus].tone]}>
                        {STOCK_META[alt.stockStatus].label} ({alt.quantityAvailable})
                      </span>
                    </button>
                  </li>
                ),
              )}
            </ul>
          )}
        </section>
        <p className="text-[12px] text-graphite-400">Unit cost {formatCurrency(part.unitCost, part.currency)}</p>
      </div>
    </aside>
  );
}

export function InventoryPage() {
  const [query, setQuery] = useState('');
  const [stock, setStock] = useState<StockStatus | ''>('');
  const [selected, setSelected] = useState<string | null>(null);
  const deferred = useDeferredValue(query.trim());
  const parts = useParts({ query: deferred || undefined });
  const all = useParts({});
  const rows = useMemo(() => (parts.data ?? []).filter((p) => !stock || p.stockStatus === stock), [parts.data, stock]);
  const selectedPart = (all.data ?? parts.data ?? []).find((p) => p.partNumber === selected) ?? null;

  return (
    <div className="flex h-full flex-col pb-20">
      <PageHeader
        title="Spare parts inventory"
        description="Stock in the Spare Parts Warehouse (racks WH-A to WH-D). Reservations are made by the backend when a work order is committed."
        stats={
          all.data
            ? [
                { label: 'Parts', value: all.data.length },
                { label: 'Low stock', value: all.data.filter((p) => p.stockStatus === 'LOW').length, tone: 'warn' },
                { label: 'Out of stock', value: all.data.filter((p) => p.stockStatus === 'OUT_OF_STOCK').length, tone: 'crit' },
              ]
            : undefined
        }
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className={filterBarClass}>
            <div className="relative w-80">
              <IconSearch size={13} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-graphite-400" />
              <Input aria-label="Search parts" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search part number, name, description" className="pl-7" />
            </div>
            <Select aria-label="Filter by stock status" value={stock} onChange={(e) => setStock(e.target.value as StockStatus | '')} className="w-40">
              <option value="">All stock levels</option>
              {(['IN_STOCK', 'LOW', 'OUT_OF_STOCK'] as StockStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STOCK_META[s].label}
                </option>
              ))}
            </Select>
            <span className="ml-auto rounded-full bg-graphite-800 px-2.5 py-0.5 text-[12px] text-graphite-300 tabular-nums">{rows.length} parts</span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {parts.isPending && <SkeletonRows rows={8} className="p-3" />}
            {parts.isError && <ErrorState className="m-3" error={parts.error} onRetry={() => void parts.refetch()} />}
            {parts.data && rows.length === 0 && <EmptyState icon={<IconBox size={22} />} title="No parts match" body="Try a part number, a machine type or a fault keyword." />}
            {rows.length > 0 && (
              <table className="w-full border-collapse text-[14px]" aria-label="Parts">
                <thead className="sticky top-0">
                  <tr className="border-b border-graphite-700">
                    <th className={clsx(thClass)}>Part</th>
                    <th className={clsx(thClass)}>Stock</th>
                    <th className={clsx(thClass, 'text-right')}>Available</th>
                    <th className={clsx(thClass)}>Location</th>
                    <th className={clsx(thClass)}>Compatible with</th>
                    <th className={clsx(thClass)}>Alternatives</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr
                      key={p.partNumber}
                      onClick={() => setSelected(p.partNumber)}
                      aria-current={p.partNumber === selected ? 'true' : undefined}
                      className={rowClass(p.partNumber === selected)}
                    >
                      <td className="px-3 py-3">
                        <button type="button" className={clsx('text-left', focusRing)} onClick={() => setSelected(p.partNumber)}>
                          <span className="block text-graphite-100">{p.name}</span>
                          <span className="font-mono text-[11px] text-graphite-400">{p.partNumber}</span>
                        </button>
                      </td>
                      <td className="px-3 py-3">
                        <Chip tone={STOCK_META[p.stockStatus].tone}>{STOCK_META[p.stockStatus].label}</Chip>
                      </td>
                      <td className="px-3 py-3 text-right text-graphite-200 tabular-nums">
                        {p.quantityAvailable} <span className="text-graphite-400">{p.unit}</span>
                      </td>
                      <td className="px-3 py-3 font-mono text-graphite-300">{p.location.label}</td>
                      <td className="max-w-56 px-2 py-1.5 text-graphite-300">
                        <span className="line-clamp-2">{p.compatibleEquipmentTypes.map(humanize).join(', ')}</span>
                      </td>
                      <td className="px-3 py-3 font-mono text-[12px] text-graphite-300">{p.approvedAlternatives.length ? p.approvedAlternatives.join(', ') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
        {selectedPart && <PartDetail part={selectedPart} all={all.data ?? []} onSelect={setSelected} onClose={() => setSelected(null)} />}
      </div>
    </div>
  );
}
