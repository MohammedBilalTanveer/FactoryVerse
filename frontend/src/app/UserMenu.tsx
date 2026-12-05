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
import { can, ROLE_LABEL } from '@/utils/roles';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { InlineError, focusRing } from '@/components/ui/primitives';
import { IconChevronDown, IconLogout, IconRefresh, IconSpinner, IconUser } from '@/components/ui/icons';

/** Current user + demo role switcher + demo reset (supervisor/manager). */
export function UserMenu() {
  const user = useAuthStore((s) => s.user);
  const demoLogin = useAuthStore((s) => s.demoLogin);
  const signOut = useAuthStore((s) => s.signOut);
  const signingInAs = useAuthStore((s) => s.signingInAs);
  const qc = useQueryClient();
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
        className={clsx('flex h-7 items-center gap-2 rounded-md border border-graphite-700 bg-graphite-900 px-2 hover:border-graphite-500', focusRing)}
      >
        <IconUser size={14} className="text-graphite-400" />
        <span className="hidden text-[13px] whitespace-nowrap text-graphite-100 2xl:inline">{user.displayName}</span>
        <span className="text-[11px] font-semibold tracking-wider text-accent-400 uppercase">{ROLE_LABEL[user.role]}</span>
        <IconChevronDown size={13} className="text-graphite-400" />
      </button>
      {open && (
        <div role="menu" aria-label="Account and demo controls" className="absolute top-8 right-0 z-50 w-64 rounded-lg border border-graphite-600 bg-graphite-850 py-1 shadow-lg shadow-black/40">
          <div className="px-3 py-1.5 text-[12px] font-semibold tracking-wider text-graphite-400 uppercase">Switch demo role</div>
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
              <span className={u.username === user.username ? 'text-accent-400' : 'text-graphite-100'}>{u.displayName}</span>
              <span className="flex items-center gap-1.5 text-[11px] tracking-wider text-graphite-400 uppercase">
                {signingInAs === u.username && <IconSpinner size={12} />}
                {ROLE_LABEL[u.role]}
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
              <IconRefresh size={13} /> Reset demo scenario…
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
            <IconLogout size={13} /> Sign out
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
