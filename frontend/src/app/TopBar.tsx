import { clsx } from 'clsx';
import { NavLink, useLocation } from 'react-router-dom';
import { useAssets, useFactoryLayout, usePendingApprovals } from '@/hooks/queries';
import { useAuthStore } from '@/store/authStore';
import { useFactoryStore } from '@/store/factoryStore';
import { can } from '@/utils/roles';
import { focusRing } from '@/components/ui/primitives';
import { IconChevronRight, IconFactory } from '@/components/ui/icons';
import { AssetSearch } from './AssetSearch';
import { EventsChip, HealthChips } from './StatusChips';
import { UserMenu } from './UserMenu';
import { LanguageSwitcher, useT, type MessageKey } from '@/i18n';

function Breadcrumb() {
  const layout = useFactoryLayout();
  const assets = useAssets();
  const location = useLocation();
  const selectedAssetId = useFactoryStore((s) => s.selectedAssetId);
  const poseZoneId = useFactoryStore((s) => s.cameraPose?.zoneId ?? null);
  const onWorld = location.pathname === '/' || location.pathname.startsWith('/assets/');
  const asset = onWorld && selectedAssetId ? assets.data?.find((a) => a.assetId === selectedAssetId) : undefined;
  const zoneId = asset?.zoneId ?? (onWorld ? poseZoneId : null);
  const zone = zoneId ? layout.data?.zones.find((z) => z.id === zoneId) : undefined;
  const plant = layout.data?.site.name ?? 'FactoryVerse';
  const crumbs = [zone?.name ?? asset?.zoneName, asset?.name].filter(Boolean) as string[];
  return (
    <nav aria-label="Location" className="flex min-w-0 items-center gap-1 text-[13px]">
      <span className="truncate font-semibold text-graphite-100">{plant}</span>
      {crumbs.map((c) => (
        <span key={c} className="flex min-w-0 items-center gap-1 text-graphite-300">
          <IconChevronRight size={12} className="shrink-0 text-graphite-500" />
          <span className="truncate">{c}</span>
        </span>
      ))}
    </nav>
  );
}

function NavItem({ to, label, badge }: { to: string; label: MessageKey; badge?: number }) {
  const t = useT();
  return (
    <NavLink
      to={to}
      end={to === '/'}
      className={({ isActive }) =>
        clsx(
          'relative flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[14px] font-medium whitespace-nowrap transition-colors xl:px-3',
          focusRing,
          isActive ? 'bg-accent-500/12 text-accent-400 shadow-[inset_0_-2px_0_var(--color-accent-500)]' : 'text-graphite-400 hover:bg-graphite-800 hover:text-graphite-100',
        )
      }
    >
      {t(label)}
      {badge !== undefined && badge > 0 && (
        <span
          className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-status-warn px-1.5 text-[12px] font-semibold text-graphite-950 tabular-nums"
          aria-label={`${badge} pending`}
        >
          {badge}
        </span>
      )}
    </NavLink>
  );
}

export function TopBar() {
  const role = useAuthStore((s) => s.user?.role);
  const pending = usePendingApprovals();
  const isSupervisor = can(role, 'approve');
  const t = useT();
  return (
    <header className="relative z-20 flex h-14 max-md:h-auto max-md:flex-wrap max-md:gap-y-1 max-md:py-2 shrink-0 items-center gap-2 border-b border-graphite-700 bg-graphite-900/90 px-3 shadow-[0_1px_0_rgb(255_255_255/0.04),0_6px_20px_rgb(0_0_0/0.25)] lg:gap-3 lg:px-4">
      <div className="flex min-w-8 shrink-[20] items-center gap-2.5" style={{ maxWidth: 'clamp(8rem, 20vw, 26rem)' }}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-accent-400 to-accent-600 text-graphite-950 shadow-md shadow-accent-600/30">
          <IconFactory size={18} />
        </span>
        <span className="font-semibold tracking-tight md:hidden">FactoryVerse</span>
        <div className="hidden min-w-0 xl:block">
          <Breadcrumb />
        </div>
      </div>
      <nav aria-label={t('nav.main')} className="flex min-w-0 max-md:order-last max-md:w-full shrink grow-0 basis-auto items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <NavItem to="/" label="nav.world" />
        <NavItem to="/maintenance" label="nav.maintenance" />
        <NavItem to="/approvals" label="nav.approvals" badge={isSupervisor ? pending.data?.length : undefined} />
        <NavItem to="/inventory" label="nav.inventory" />
        {can(role, 'viewKnowledgeLibrary') && <NavItem to="/knowledge" label="nav.knowledge" />}
        {can(role, 'viewAnalytics') && <NavItem to="/analytics" label="nav.analytics" />}
        {can(role, 'viewFactoryConfiguration') && <NavItem to="/configuration" label="nav.configuration" />}
      </nav>
      <div className="ml-auto flex shrink-[2] items-center gap-2">
        <div className="hidden md:block">
          <AssetSearch />
        </div>
        <div className="hidden items-center gap-1.5 min-[1760px]:flex">
          <EventsChip />
          <HealthChips />
        </div>
        <LanguageSwitcher />
        <UserMenu />
      </div>
    </header>
  );
}
