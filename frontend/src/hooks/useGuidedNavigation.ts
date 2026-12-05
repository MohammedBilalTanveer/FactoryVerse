/**
 * Guided navigation: GET /api/navigation/route → NavigationRequest passed to <FactoryWorld>.
 * The route starts at the node the viewer last arrived at (or the layout's defaultStartNodeId).
 */
import { useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { factoryApi } from '@/services/endpoints';
import { errorMessage } from '@/services/apiClient';
import { useFactoryStore } from '@/store/factoryStore';
import { toast } from '@/store/toastStore';
import { uuid } from '@/utils/uuid';

export interface NavigateTarget {
  assetId?: string;
  zoneId?: string;
}

export function useGuidedNavigation() {
  const routerNavigate = useNavigate();
  const location = useLocation();

  const navigateTo = useCallback(
    async (target: NavigateTarget, label?: string) => {
      const store = useFactoryStore.getState();
      // Guided navigation happens in the Factory World; switch route first if needed.
      const onWorld = location.pathname === '/' || location.pathname.startsWith('/assets/');
      if (!onWorld) routerNavigate(target.assetId ? `/assets/${encodeURIComponent(target.assetId)}` : '/');
      store.beginRouting();
      try {
        const route = await factoryApi.route({
          fromNodeId: store.lastNodeId ?? undefined,
          toAssetId: target.assetId,
          toZoneId: target.assetId ? undefined : target.zoneId,
        });
        useFactoryStore.getState().startNavigation({
          requestId: uuid(),
          target: { assetId: target.assetId ?? null, zoneId: target.zoneId ?? null },
          route,
        });
        if (target.assetId) useFactoryStore.setState({ selectedAssetId: target.assetId, drawerOpen: false });
      } catch (e) {
        const msg = errorMessage(e);
        useFactoryStore.getState().failNavigation(msg);
        toast({ tone: 'crit', title: `Could not plan a route${label ? ` to ${label}` : ''}`, body: msg });
      }
    },
    [location.pathname, routerNavigate],
  );

  const stop = useCallback(() => useFactoryStore.getState().endNavigation(), []);

  return { navigateTo, stop };
}
