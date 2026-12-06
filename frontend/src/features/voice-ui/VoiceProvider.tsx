/**
 * Owns the single voice session (Session 3's useVoiceSession) and bridges it to the app:
 * - starts/ends the session, restarting when language / mic mode / device change;
 * - pushes VoiceContext (selected asset, zone, camera mode) via updateContext;
 * - handles ui.navigate / ui.select_asset commands;
 * - mirrors workflow.update snapshots into the workflow store (proposal card) and query cache.
 */
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVoiceSession } from '@/features/voice-ui/audio/useVoiceSession';
import type { VoiceSession } from '@/types/voice';
import type { VoiceContext as VoiceCtx } from '@/types/contracts';
import { useUiStore } from '@/store/uiStore';
import { useFactoryStore } from '@/store/factoryStore';
import { useWorkflowStore } from '@/store/workflowStore';
import { useAssets } from '@/hooks/queries';
import { applyWorkOrderResponse } from '@/hooks/mutations';
import { useSummaryStore } from '@/store/summaryStore';
import { resolvePageTarget } from './commandRegistry';
import { useGuidedNavigation } from '@/hooks/useGuidedNavigation';

/**
 * Spatial focus actions added to factoryStore by the 3-D/spatial workstream. They are called through
 * optional chaining so the voice UI works before (and without) that store change.
 */
interface SpatialFocusActions {
  focusAsset?: (assetId: string) => void;
  focusSpace?: (spaceId: string) => void;
}

/** After an asset/location result: pick the right floor/space in the 3-D view when the store supports it. */
export function applySpatialFocus(cmd: { assetId?: string | null; zoneId?: string | null }): void {
  const store = useFactoryStore.getState() as unknown as SpatialFocusActions;
  if (cmd.assetId) store.focusAsset?.(cmd.assetId);
  else if (cmd.zoneId) store.focusSpace?.(cmd.zoneId);
}

const Ctx = createContext<VoiceSession | null>(null);

export function useVoice(): VoiceSession {
  const v = useContext(Ctx);
  if (!v) throw new Error('useVoice must be used inside <VoiceProvider>');
  return v;
}

/** Optional access (components that may render outside the provider, e.g. in tests). */
export function useOptionalVoice(): VoiceSession | null {
  return useContext(Ctx);
}

function VoiceBridge({ session }: { session: VoiceSession }) {
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const language = useUiStore((s) => s.language);
  const micMode = useUiStore((s) => s.micMode);
  const deviceId = useUiStore((s) => s.micDeviceId);
  const selectedAssetId = useFactoryStore((s) => s.selectedAssetId);
  const poseZoneId = useFactoryStore((s) => s.cameraPose?.zoneId ?? null);
  const cameraMode = useFactoryStore((s) => s.cameraMode);
  const assets = useAssets();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { navigateTo } = useGuidedNavigation();
  const navigateToRef = useRef(navigateTo);
  navigateToRef.current = navigateTo;

  const selectedZoneId = selectedAssetId ? (assets.data?.find((a) => a.assetId === selectedAssetId)?.zoneId ?? null) : null;
  const context: VoiceCtx = { selectedAssetId, currentZoneId: poseZoneId ?? selectedZoneId, viewMode: cameraMode };
  const contextRef = useRef(context);
  contextRef.current = context;

  // Start / restart the session.
  useEffect(() => {
    const s = sessionRef.current;
    void s.start({ language, micMode, deviceId: deviceId ?? undefined, context: contextRef.current }).catch(() => {
      /* surfaced through session.error */
    });
    return () => sessionRef.current.end();
  }, [language, micMode, deviceId]);

  // Context sync (debounced).
  const ctxKey = `${context.selectedAssetId}|${context.currentZoneId}|${context.viewMode}`;
  useEffect(() => {
    const t = setTimeout(() => sessionRef.current.updateContext(contextRef.current), 250);
    return () => clearTimeout(t);
  }, [ctxKey]);

  // UI commands from the agent.
  const onUiCommand = session.onUiCommand;
  useEffect(
    () =>
      onUiCommand((msg) => {
        if (msg.type === 'ui.navigate') {
          applySpatialFocus({ assetId: msg.assetId, zoneId: msg.zoneId });
          if (msg.assetId || msg.zoneId) void navigateToRef.current({ assetId: msg.assetId, zoneId: msg.zoneId });
        } else if (msg.type === 'ui.navigate_page') {
          const target = resolvePageTarget(msg.page, msg.params);
          if (target) navigate(target);
        } else if (msg.type === 'ui.show_summary') {
          useSummaryStore.getState().show(msg.summary);
        } else if (msg.type === 'ui.select_asset' && msg.assetId) {
          useFactoryStore.getState().selectAsset(msg.assetId);
          applySpatialFocus({ assetId: msg.assetId });
          navigate(`/assets/${encodeURIComponent(msg.assetId)}`);
        }
      }),
    [onUiCommand, navigate],
  );

  // Workflow snapshots → proposal card.
  const wf = session.workflow;
  const wfAt = wf?.at;
  useEffect(() => {
    if (!wf) return;
    const store = useWorkflowStore.getState();
    store.setStage(wf.stage, wf.message);
    if (wf.assetId) useFactoryStore.getState().setHighlights([wf.assetId]);
    const wo = wf.workOrder;
    if (!wo) return;
    if (wf.stage === 'SUPERSEDED' || wo.status === 'SUPERSEDED') {
      store.markSuperseded(wo);
      applyWorkOrderResponse(qc, wo);
      return;
    }
    if (wo.status === 'AWAITING_WORKER_CONFIRMATION') {
      store.setProposal(wo, 'voice', wf.evidence);
      applyWorkOrderResponse(qc, wo);
      const f = useFactoryStore.getState();
      f.setDrawerTab('request');
      return;
    }
    // Later stages relayed by the gateway from backend responses: version-guarded cache update.
    if (store.active?.workOrderId === wo.id) applyWorkOrderResponse(qc, wo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wfAt]);

  return null;
}

export function VoiceProvider({ children }: { children: ReactNode }) {
  const session = useVoiceSession();
  return (
    <Ctx.Provider value={session}>
      <VoiceBridge session={session} />
      {children}
    </Ctx.Provider>
  );
}
