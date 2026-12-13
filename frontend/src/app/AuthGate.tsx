import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect } from 'react';
import { setUnauthorizedHandler } from '@/services/apiClient';
import { useAuthStore } from '@/store/authStore';
import { toast } from '@/store/toastStore';
import { IconSpinner } from '@/components/ui/icons';
import { SignInScreen } from './SignInScreen';

const AppShell = lazy(() => import('./AppShell').then((m) => ({ default: m.AppShell })));

export function AuthGate() {
  const status = useAuthStore((s) => s.status);
  const verify = useAuthStore((s) => s.verify);
  const qc = useQueryClient();

  useEffect(() => {
    void verify();
  }, [verify]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (useAuthStore.getState().status !== 'authenticated') return;
      useAuthStore.getState().signOut();
      qc.clear();
      toast({ tone: 'warn', title: 'Session expired', body: 'Please sign in again.' });
    });
    return () => setUnauthorizedHandler(null);
  }, [qc]);

  if (status === 'checking') {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-graphite-400" role="status">
        <IconSpinner size={16} /> Checking session…
      </div>
    );
  }
  if (status === 'anonymous') return <SignInScreen />;
  return (
    <Suspense fallback={<div className="grid h-full place-items-center text-graphite-300" role="status">Opening workspace…</div>}>
      <AppShell />
    </Suspense>
  );
}
