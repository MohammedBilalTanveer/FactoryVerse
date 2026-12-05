import { clsx } from 'clsx';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAssets } from '@/hooks/queries';
import { useFactoryStore } from '@/store/factoryStore';
import { searchAssets } from '@/utils/assetSearch';
import { ASSET_STATUS_META, TONE_BG, TONE_TEXT } from '@/utils/status';
import { IconSearch } from '@/components/ui/icons';
import { useGuidedNavigation } from '@/hooks/useGuidedNavigation';

/**
 * Global asset search (name / tag / alias) with keyboard navigation.
 * Enter selects the asset and opens it in the Factory World; Shift+Enter starts guided navigation.
 * Ctrl+K or "/" focuses the box.
 */
export function AssetSearch() {
  const assets = useAssets();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const navigate = useNavigate();
  const { navigateTo } = useGuidedNavigation();

  const results = useMemo(() => searchAssets(assets.data ?? [], query), [assets.data, query]);

  useEffect(() => {
    setActive(0);
    useFactoryStore.getState().setHighlights(query.trim() ? results.map((r) => r.asset.assetId) : []);
  }, [query, results]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const choose = (index: number, guide: boolean) => {
    const r = results[index];
    if (!r) return;
    setOpen(false);
    setQuery('');
    useFactoryStore.getState().setHighlights([]);
    inputRef.current?.blur();
    if (guide) {
      void navigateTo({ assetId: r.asset.assetId }, r.asset.name);
    } else {
      useFactoryStore.getState().selectAsset(r.asset.assetId);
      navigate(`/assets/${encodeURIComponent(r.asset.assetId)}`);
    }
  };

  const showList = open && query.trim().length > 0;

  return (
    <div className="relative w-48 shrink-0 2xl:w-72">
      <label htmlFor={`${listId}-input`} className="sr-only">
        Search assets by name, tag or alias
      </label>
      <IconSearch size={14} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-graphite-400" />
      <input
        ref={inputRef}
        id={`${listId}-input`}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        value={query}
        placeholder="Search assets  (Ctrl+K)"
        autoComplete="off"
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, Math.max(0, results.length - 1)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(active, e.shiftKey);
          } else if (e.key === 'Escape') {
            setQuery('');
            setOpen(false);
            useFactoryStore.getState().setHighlights([]);
          }
        }}
        className="h-7 w-full rounded-md border border-graphite-600 bg-graphite-850 pr-2 pl-7 text-[13px] text-graphite-100 placeholder:text-graphite-500 focus:border-accent-500 focus:outline-none"
      />
      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Matching assets"
          className="absolute top-8 right-0 left-0 z-50 max-h-80 overflow-y-auto rounded-lg border border-graphite-600 bg-graphite-850 py-1 shadow-lg shadow-black/40"
        >
          {assets.isError && <li className="px-3 py-2 text-[13px] text-status-crit">Asset list unavailable</li>}
          {results.length === 0 && !assets.isError && (
            <li className="px-3 py-2 text-[13px] text-graphite-400">{assets.isPending ? 'Loading assets…' : 'No matching asset'}</li>
          )}
          {results.map((r, i) => {
            const meta = ASSET_STATUS_META[r.asset.status];
            return (
              <li
                key={r.asset.assetId}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(i, e.shiftKey);
                }}
                onMouseEnter={() => setActive(i)}
                className={clsx('cursor-pointer px-3 py-1.5', i === active ? 'bg-graphite-700' : '')}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[14px] text-graphite-100">{r.asset.name}</span>
                  <span className={clsx('flex shrink-0 items-center gap-1 text-[12px]', TONE_TEXT[meta.tone])}>
                    <span className={clsx('h-1.5 w-1.5 rounded-full', TONE_BG[meta.tone])} aria-hidden="true" />
                    {meta.label}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[12px] text-graphite-400">
                  <span className="font-mono">{r.asset.assetId}</span>
                  <span>·</span>
                  <span className="truncate">{r.asset.zoneName}</span>
                  {r.matchedOn.startsWith('alias') && <span className="truncate text-graphite-500">· {r.matchedOn}</span>}
                </div>
              </li>
            );
          })}
          {results.length > 0 && (
            <li className="border-t border-graphite-700 px-3 pt-1.5 pb-1 text-[11px] text-graphite-500" aria-hidden="true">
              Enter: open · Shift+Enter: guided navigation · Esc: clear
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
