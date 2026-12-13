import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useDemoUsers, useHealth } from '@/hooks/queries';
import { useAuthStore } from '@/store/authStore';
import { Button, ErrorState, SkeletonRows, focusRing } from '@/components/ui/primitives';
import { IconChevronRight, IconFactory, IconSpinner, IconUser, IconLayers, IconWrench, IconShield, IconChart } from '@/components/ui/icons';
import { useT, LanguageSwitcher } from '@/i18n';
import type { Role } from '@/types/contracts';
import { clsx } from 'clsx';
import { preloadFactoryWorld } from '@/features/dashboard/loadFactoryWorld';

const roleIcons = { PLANT_ADMIN: IconLayers, OPERATOR: IconFactory, TECHNICIAN: IconWrench, SUPERVISOR: IconShield, MANAGER: IconChart, AGENT: IconUser };

const ROLE_BLURB: Record<Role, string> = {
  PLANT_ADMIN: 'Configures buildings, floors, rooms and machines; publishes factory layouts.',
  OPERATOR: 'Explore the plant, report faults by voice or form, confirm own requests.',
  TECHNICIAN: 'Operator rights plus start and complete committed work orders.',
  SUPERVISOR: 'Approve or reject requests, see the audit trail, reset the demo.',
  MANAGER: 'Everything a supervisor can do, plus operations analytics.',
  AGENT: 'Service account.',
};

/** First-load screen: one click per seeded demo role. No passwords are shown or typed. */
export function SignInScreen() {
  const users = useDemoUsers();
  const health = useHealth();
  const t = useT();
  const demoLogin = useAuthStore((s) => s.demoLogin);
  const signingInAs = useAuthStore((s) => s.signingInAs);
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const { pathname } = useLocation();
  const enteringWorld = pathname === '/' || pathname.startsWith('/assets/');
  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (!enteringWorld || connection?.saveData || ['slow-2g', '2g'].includes(connection?.effectiveType ?? '')) return;
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(preloadFactoryWorld, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(preloadFactoryWorld, 1200);
    return () => window.clearTimeout(id);
  }, [enteringWorld]);
  const signIn = async (username: string) => {
    if (enteringWorld) preloadFactoryWorld();
    setError(null);
    try {
      qc.clear();
      await demoLogin(username);
    } catch (e) {
      setError(e);
    }
  };

  return (
    <main className="signin-screen">
      <div className="signin-layout">
        <div className="signin-hero">
          <div className="signin-brand"><IconFactory size={22} /> FactoryVerse</div>
          <div className="signin-intro">
            <h1>{t('signin.tagline')}</h1>
            <p>{t('signin.disclaimer')}</p>
          </div>
        </div>
        <div className="signin-access">
          <section aria-labelledby="signin-title">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
              <h2 id="signin-title" className="text-2xl font-semibold tracking-tight text-graphite-100">
                {t('signin.title')}
              </h2>
              <LanguageSwitcher />
            </div>
            <p className="mb-5 max-w-md text-[13px] leading-relaxed text-graphite-300">{t('signin.hint')}</p>
            <div>
              {users.isPending && <SkeletonRows rows={4} />}
              {users.isError && (
                <ErrorState
                  error={users.error}
                  onRetry={() => void users.refetch()}
                  title={users.error && (users.error as { status?: number }).status === 404 ? 'Demo sign-in is disabled on this server' : undefined}
                />
              )}
              {users.data && users.data.length === 0 && <p className="p-3 text-[13px] text-graphite-400">No demo users configured.</p>}
              {users.data && (
                <ul className="space-y-2">
                  {users.data.map((u) => {
                    const RoleIcon = roleIcons[u.role];
                    return (
                      <li key={u.username}>
                        <button
                          type="button"
                          onClick={() => void signIn(u.username)}
                          disabled={!!signingInAs}
                          className={clsx(
                            'group flex w-full items-center gap-3.5 rounded-xl border border-graphite-700 bg-graphite-850/80 px-3.5 py-3 text-left transition-all duration-150 hover:-translate-y-px hover:border-accent-600 hover:bg-graphite-800 hover:shadow-lg hover:shadow-black/30 disabled:opacity-60 disabled:hover:translate-y-0',
                            focusRing,
                          )}
                        >
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-graphite-700 text-graphite-200 transition-colors group-hover:bg-accent-600/25 group-hover:text-accent-400">
                            {signingInAs === u.username ? <IconSpinner size={18} /> : <RoleIcon size={18} />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="text-[14px] font-medium text-graphite-100">{u.displayName}</span>
                              <span className="rounded-full border border-accent-600/50 bg-accent-500/10 px-2 py-px text-[11px] font-semibold tracking-wider text-accent-400 uppercase">{t(`role.${u.role}`)}</span>
                            </span>
                            <span className="mt-0.5 block text-[13px] leading-snug text-graphite-400">{ROLE_BLURB[u.role]}</span>
                          </span>
                          <IconChevronRight size={16} className="shrink-0 text-graphite-500 transition-transform group-hover:translate-x-0.5 group-hover:text-accent-400" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {error != null && <ErrorState className="mt-3" error={error} title="Sign-in failed" />}
            </div>
          </section>

          <p className="mt-6 flex items-center justify-start gap-2 text-center text-[12px] text-graphite-400">
            <span className={clsx('h-2 w-2 rounded-full', health.isPending ? 'bg-status-muted' : health.isError ? 'bg-status-crit' : 'bg-status-ok')} aria-hidden="true" />
            <span>
              Backend: {health.isPending ? 'checking…' : health.isError ? 'unreachable' : `${health.data.status} · v${health.data.version}`}
            </span>
          </p>
          <p className="mt-2 text-[11px] text-graphite-500">{t('signin.builtBy')}</p>
          {users.isError && (
            <div className="mt-2 flex justify-center">
              <Button size="sm" variant="ghost" onClick={() => void health.refetch()}>
                Check backend again
              </Button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
