import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { multiFloorAssets, multiFloorLayout, FIRST_FLOOR_ID } from '@/test/fixtures.multifloor';
import { useFactoryStore } from '@/store/factoryStore';
import { buildSpatialIndex } from '@/store/spatial';
import { SpatialAnnouncer, SpatialNavigator, groupPlaces } from './SpatialNavigator';
import { seedAssets, seedLayout } from '@/scene/dev/adapter';

const assets = multiFloorAssets();
const layout = multiFloorLayout(assets);

beforeEach(() => {
  useFactoryStore.getState().reset();
  useFactoryStore.getState().setSpatialIndex(buildSpatialIndex(layout, assets));
});

describe('groupPlaces', () => {
  it('groups machines by floor and room, top floor first', () => {
    const g = groupPlaces(layout, assets);
    expect(g[0].floorId).toBe(FIRST_FLOOR_ID);
    const testing = g[0].rooms.find((r) => r.id === 'SP_1F_TESTING_ROOM')!;
    expect(testing.assets.map((a) => a.assetId)).toContain('CNC-C03');
    expect(g.flatMap((x) => x.rooms.flatMap((r) => r.assets)).length).toBe(assets.length);
  });
  it('single-floor layouts list zones', () => {
    const a = seedAssets();
    const g = groupPlaces(seedLayout(a), a);
    expect(g).toHaveLength(1);
    expect(g[0].rooms.length).toBeGreaterThan(3);
  });
});

describe('SpatialNavigator (keyboard, no 3-D)', () => {
  it('selects a machine and switches floor with the keyboard, and announces it', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <SpatialAnnouncer />
        <SpatialNavigator layout={layout} assets={assets} />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: 'Show First Floor' }));
    expect(useFactoryStore.getState().floorView.floorId).toBe(FIRST_FLOOR_ID);
    expect(screen.getByRole('button', { name: 'Show First Floor' })).toHaveAttribute('aria-current', 'true');
    const nav = screen.getByRole('navigation', { name: /floors, rooms and machines/i });
    const btn = within(nav).getByRole('button', { name: /CNC-C03/ });
    btn.focus();
    await user.keyboard('{Enter}');
    expect(useFactoryStore.getState().selectedAssetId).toBe('CNC-C03');
    expect(screen.getByTestId('spatial-announcer')).toHaveTextContent(/CNC-C03/);
    await user.click(within(nav).getByRole('button', { name: /Go to room Testing Room/ }));
    expect(useFactoryStore.getState().focusSpaceRequest?.spaceId).toBe('SP_1F_TESTING_ROOM');
    await user.click(within(nav).getByRole('button', { name: 'Hide First Floor' }));
    expect(useFactoryStore.getState().hiddenFloorIds).toContain(FIRST_FLOOR_ID);
    expect(screen.getByTestId('spatial-announcer')).toHaveTextContent('First Floor hidden');
  });
});
