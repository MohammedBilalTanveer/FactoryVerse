import { useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { useDemoUsers } from '@/hooks/queries';
import { useResetDemo } from '@/hooks/mutations';
import { useAuthStore } from '@/store/authStore';
import { useWorkflowStore } from '@/store/workflowStore';
import { useFactoryStore } from '@/store/factoryStore';
import { toast } from '@/store/toastStore';
import { errorMessage } from '@/services/apiClient';
import { can } from '@/utils/roles';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { InlineError, focusRing } from '@/components/ui/primitives';
import { useT } from '@/i18n';
import { IconChevronDown, IconLogout, IconRefresh, IconSpinner } from '@/components/ui/icons';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

function Avatar({ name, size = 'sm', active = false }: { name: string; size?: 'sm' | 'md'; active?: boolean }) {
  return (
    <span
      aria-hidden="true"
      // Initials are drawn by CSS, not DOM text, so they never join a parent button's visible label
      // (axe label-content-name-mismatch: the accessible name must contain the visible text).
      data-initials={initials(name)}
      className={clsx(
        'flex shrink-0 items-center justify-center rounded-full font-semibold before:content-[attr(data-initials)]',
        size === 'sm' ? 'h-6 w-6 text-[11px]' : 'h-7 w-7 text-[12px]',
        active ? 'bg-accent-500 text-graphite-950' : 'bg-graphite-700 text-graphite-100',
      )}
    />
  );
}

/** Account menu: who is signed in, one-click "Switch account" (demo roles) with the role of each person, demo reset (supervisor/manager) and sign out. */
export function UserMenu() {
  const user = useAuthStore((s) => s.user);
  const demoLogin = useAuthStore((s) => s.demoLogin);
  const signOut = useAuthStore((s) => s.signOut);
  const signingInAs = useAuthStore((s) => s.signingInAs);
  const qc = useQueryClient();
  const t = useT();
  const users = useDemoUsers();
  const reset = useResetDemo();
  const [open, setOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!user) return null;

  const switchTo = async (username: string) => {
    try {
      await demoLogin(username);
      // Role-dependent data: drop it and refetch what is on screen with the new token.
      void qc.resetQueries();
      useWorkflowStore.getState().clear();
      setOpen(false);
    } catch (e) {
      toast({ tone: 'crit', title: 'Role switch failed', body: errorMessage(e) });
    }
  };

  const doReset = () =>
    reset.mutate(undefined, {
      onSuccess: (r) => {
        setConfirmReset(false);
        useWorkflowStore.getState().clear();
        useFactoryStore.getState().endNavigation();
        toast({ tone: 'info', title: 'Demo reset', body: `Scenario ${r.scenario} restored.` });
      },
    });

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title={t('account.button')}
        className={clsx('flex h-9 items-center gap-2 rounded-lg border border-graphite-600 bg-graphite-850 py-1 pr-2 pl-1.5 hover:border-accent-500', focusRing)}
      >
        <Avatar name={user.displayName} active />
        {/* The accessible name comes from this visible text (screen-reader only below md), then the hint. */}
        <span className="sr-only flex-col items-start leading-tight md:not-sr-only md:flex">
          <span className="text-[13px] font-medium whitespace-nowrap text-graphite-100">{user.displayName}</span>
          <span className="text-[10px] font-semibold tracking-wider whitespace-nowrap text-accent-400 uppercase">
            <span className="sr-only">, </span>
            {t(`role.${user.role}`)}
          </span>
        </span>
        <span className="sr-only">. {t('account.button')}</span>
        <IconChevronDown size={13} className="text-graphite-400" />
      </button>
      {open && (
        <div role="menu" aria-label={t('account.menu')} className="absolute top-10 right-0 z-50 w-72 rounded-lg border border-graphite-600 bg-graphite-850 py-1 shadow-lg shadow-black/40">
          <div className="flex items-center gap-2 px-3 py-2">
            <Avatar name={user.displayName} size="md" active />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[13px] font-medium text-graphite-100">{user.displayName}</div>
              <div className="text-[11px] text-graphite-400">{t('account.signedInAs')} {t(`role.${user.role}`)}</div>
            </div>
          </div>
          <div className="border-t border-graphite-700 px-3 pt-2 pb-1 text-[12px] font-semibold tracking-wider text-graphite-400 uppercase">{t('account.switch')}</div>
          <p className="px-3 pb-1 text-[12px] text-graphite-400">{t('account.switchHint')}</p>
          {users.isPending && <div className="px-3 py-1.5 text-[13px] text-graphite-400">Loading…</div>}
          {users.isError && <div className="px-3 py-1.5 text-[13px] text-status-crit">Demo users unavailable</div>}
          {users.data?.map((u) => (
            <button
              key={u.username}
              role="menuitemradio"
              aria-checked={u.username === user.username}
              type="button"
              disabled={!!signingInAs || u.username === user.username}
              onClick={() => void switchTo(u.username)}
              className={clsx('flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-graphite-700 disabled:cursor-default', focusRing)}
            >
              <span className="flex items-center gap-2">
                <Avatar name={u.displayName} active={u.username === user.username} />
                <span className={u.username === user.username ? 'text-accent-400' : 'text-graphite-100'}>{u.displayName}</span>
              </span>
              <span className="flex items-center gap-1.5 text-[11px] tracking-wider text-graphite-400 uppercase">
                {signingInAs === u.username && <IconSpinner size={12} />}
                {t(`role.${u.role}`)}
              </span>
            </button>
          ))}
          <div className="my-1 border-t border-graphite-700" />
          {can(user.role, 'resetDemo') && (
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                setOpen(false);
                reset.reset();
                setConfirmReset(true);
              }}
              className={clsx('flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-graphite-100 hover:bg-graphite-700', focusRing)}
            >
              <IconRefresh size={13} /> {t('account.resetDemo')}
            </button>
          )}
          <button
            role="menuitem"
            type="button"
            onClick={() => {
              signOut();
              qc.clear();
              useWorkflowStore.getState().clear();
            }}
            className={clsx('flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-graphite-100 hover:bg-graphite-700', focusRing)}
          >
            <IconLogout size={13} /> {t('account.signOut')}
          </button>
        </div>
      )}
      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={doReset}
        loading={reset.isPending}
        danger
        title="Reset the demo scenario?"
        confirmLabel="Reset demo"
        body={
          <p>
            This deletes all fault reports, work orders, approvals and events, restores inventory and simulated telemetry to the
            <span className="font-mono"> demo-default</span> scenario, and notifies every connected user.
          </p>
        }
        error={reset.isError ? <InlineError error={reset.error} /> : null}
      />
    </div>
  );
}
