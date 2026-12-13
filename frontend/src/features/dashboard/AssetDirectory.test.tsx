import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { seedAssets, seedLayout } from '@/scene/dev/adapter';
import { useFactoryStore } from '@/store/factoryStore';
import type { Asset } from '@/types/contracts';
import { AssetDirectory } from './AssetDirectory';

const assets: Asset[] = seedAssets().map((a, i) => ({ ...a, status: i === 0 ? 'WARNING' : 'OPERATIONAL' }));
const layout = seedLayout(assets);
const tag = assets[0].assetId;

const show = (list: Asset[] = assets) => (
  <MemoryRouter>
    <AssetDirectory layout={layout} assets={list} />
  </MemoryRouter>
);
const list = () => screen.getByRole('list', { name: 'Zones and assets' });
const rows = () => assets.filter((a) => within(list()).queryByText(a.assetId));
const chip = (name: RegExp) => within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', { name });

describe('AssetDirectory', () => {
  beforeEach(() => useFactoryStore.getState().reset());

  it('filters by status with one click and clears it with a second', () => {
    render(show());
    expect(rows()).toHaveLength(assets.length);
    fireEvent.click(chip(/Warning/));
    expect(chip(/Warning/)).toHaveAttribute('aria-pressed', 'true');
    expect(rows().map((a) => a.assetId)).toEqual([tag]);
    fireEvent.click(chip(/Warning/));
    expect(rows()).toHaveLength(assets.length);
  });

  it('keeps an active filter reachable when its last machine recovers', () => {
    const { rerender } = render(show());
    fireEvent.click(chip(/Warning/));
    rerender(show(assets.map((a) => ({ ...a, status: 'OPERATIONAL' }))));
    expect(chip(/Warning/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(rows()).toHaveLength(assets.length);
  });

  it('selects a machine from its row and offers navigation to it', () => {
    render(show());
    fireEvent.click(within(list()).getByRole('button', { name: new RegExp(tag) }));
    expect(useFactoryStore.getState().selectedAssetId).toBe(tag);
    expect(within(list()).getByRole('button', { name: `Navigate to ${assets[0].name}` })).toBeInTheDocument();
  });
});
