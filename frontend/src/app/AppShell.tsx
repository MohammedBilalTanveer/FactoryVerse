import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useFactoryEvents } from '@/hooks/useFactoryEvents';
import { Toaster } from '@/components/ui/Toaster';
import { FactoryWorldPage } from '@/features/dashboard/FactoryWorldPage';
// Secondary pages load on demand so the first screen downloads less JavaScript.
const AnalyticsPage = lazy(() => import('@/features/dashboard/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const MaintenancePage = lazy(() => import('@/features/maintenance/MaintenancePage').then((m) => ({ default: m.MaintenancePage })));
const ApprovalsPage = lazy(() => import('@/features/supervisor/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })));
const InventoryPage = lazy(() => import('@/features/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const ConfigurationPage = lazy(() => import('@/features/factory-config').then((m) => ({ default: m.ConfigurationPage })));
const KnowledgePage = lazy(() => import('@/features/knowledge').then((m) => ({ default: m.KnowledgePage })));
import { VoiceProvider } from '@/features/voice-ui/VoiceProvider';
import { VoiceDock } from '@/features/voice-ui/VoiceDock';
import { AssistantSummaryCard } from '@/features/voice-ui/AssistantSummaryCard';
import { useSummaryStore } from '@/store/summaryStore';
import { useWorkflowStore } from '@/store/workflowStore';
import { useFactoryStore } from '@/store/factoryStore';
import { useAuthStore } from '@/store/authStore';
import { Button } from '@/components/ui/primitives';
import { IconClipboard } from '@/components/ui/icons';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { RouteAnnouncer } from './RouteAnnouncer';
import { TopBar } from './TopBar';

/** Off the world page, a pending proposal is surfaced as a compact prompt above the voice dock. */
function PendingProposalPrompt() {
  const active = useWorkflowStore((s) => s.active);
  const location = useLocation();
  const navigate = useNavigate();
  const onWorld = location.pathname === '/' || location.pathname.startsWith('/assets/');
  if (!active || onWorld) return null;
  return (
    <div className="pointer-events-auto fixed bottom-24 left-1/2 z-30 -translate-x-1/2">
      <div className="flex items-center gap-3 glass-bg rounded-xl border border-accent-600/70 px-4 py-2.5">
        <IconClipboard size={15} className="text-accent-400" />
        <span className="text-[13px] text-graphite-200">
          Request {active.snapshot.requestNumber} for {active.snapshot.assetName} needs your review
        </span>
        <Button
          size="sm"
          variant="primary"
          onClick={() => {
            useFactoryStore.getState().setDrawerTab('request');
            navigate(`/assets/${encodeURIComponent(active.snapshot.assetId)}`);
          }}
        >
          Review
        </Button>
      </div>
    </div>
  );
}

export function AppShell() {
  useFactoryEvents();
  const token = useAuthStore((s) => s.token);
  const { pathname } = useLocation();
  // Summary cards belong to the identity that asked; drop them on sign-out / account switch.
  useEffect(() => () => useSummaryStore.getState().reset(), [token]);
  return (
    // Keyed on the token: a role switch restarts the voice session with the new identity.
    <VoiceProvider key={token ?? 'anon'}>
      <div className="flex h-full flex-col overflow-hidden bg-graphite-950">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-1 focus:left-1 focus:z-[70] focus:rounded-md focus:bg-graphite-800 focus:px-2 focus:py-1 focus:text-[13px]"
        >
          Skip to content
        </a>
        <RouteAnnouncer />
        <TopBar />
        <main id="main" tabIndex={-1} className="relative min-h-0 flex-1 focus:outline-none">
          <ErrorBoundary resetKey={pathname}>
          <Suspense fallback={<div className="p-6 text-[13px] text-graphite-400" role="status" aria-busy="true">Loading…</div>}>
          <Routes>
            <Route path="/" element={<FactoryWorldPage />} />
            <Route path="/assets/:assetId" element={<FactoryWorldPage />} />
            <Route path="/maintenance" element={<MaintenancePage />} />
            <Route path="/approvals" element={<ApprovalsPage />} />
            <Route path="/inventory" element={<InventoryPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/knowledge" element={<KnowledgePage />} />
            <Route path="/configuration" element={<ConfigurationPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>
          </ErrorBoundary>
        </main>
        <VoiceDock />
        <AssistantSummaryCard />
        <PendingProposalPrompt />
        <Toaster />
      </div>
    </VoiceProvider>
  );
}
