import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { seedAssets, seedLayout } from '@/scene/dev/adapter';
import { WorldLoader, planModel } from './WorldLoader';

const assets = seedAssets();
const layout = seedLayout(assets);

describe('planModel', () => {
  it('places every zone and machine inside the plan', () => {
    const plan = planModel(layout, assets)!;
    expect(plan.zones).toHaveLength(layout.zones.length);
    expect(plan.machines.length).toBeGreaterThan(0);
    for (const z of plan.zones) {
      expect(z.x).toBeGreaterThanOrEqual(0);
      expect(z.x + z.w).toBeLessThanOrEqual(1.0001);
      expect(z.y + z.d).toBeLessThanOrEqual(1.0001);
    }
  });
  it('has no model for a layout without zones', () => {
    expect(planModel({ ...layout, zones: [] }, assets)).toBeNull();
  });
});

describe('WorldLoader', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('names the stage, works before the layout is there, and goes away when done', () => {
    const { rerender } = render(<WorldLoader stage="layout" />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading the factory layout');
    rerender(<WorldLoader stage="scene" layout={layout} assets={assets} />);
    expect(screen.getByRole('status')).toHaveTextContent('Building your factory');
    rerender(<WorldLoader stage="done" layout={layout} assets={assets} />);
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.queryByTestId('world-loader')).toBeNull();
  });

  it('shows the hovered machine and selects it on click', () => {
    const onSelect = vi.fn();
    const { container } = render(<WorldLoader stage="scene" layout={layout} assets={assets} onSelectAsset={onSelect} />);
    const machines = planModel(layout, assets)!.machines;
    const last = container.querySelectorAll('.wl-machine')[machines.length - 1];
    const asset = machines[machines.length - 1].asset;
    fireEvent.pointerEnter(last);
    expect(screen.getByText(asset.assetId)).toBeInTheDocument();
    fireEvent.click(last);
    expect(onSelect).toHaveBeenCalledWith(asset.assetId);
  });
});
