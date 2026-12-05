import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFactoryStore } from '@/store/factoryStore';
import { applySpatialFocus } from './VoiceProvider';

describe('applySpatialFocus', () => {
  afterEach(() => {
    useFactoryStore.setState({ focusAsset: undefined, focusSpace: undefined } as never);
  });

  it('is a no-op when the store has no spatial actions yet', () => {
    expect(() => applySpatialFocus({ assetId: 'CNC-A01' })).not.toThrow();
  });

  it('focuses the asset when the store provides focusAsset', () => {
    const focusAsset = vi.fn();
    const focusSpace = vi.fn();
    useFactoryStore.setState({ focusAsset, focusSpace } as never);
    applySpatialFocus({ assetId: 'CNC-A01', zoneId: 'MACHINING_HALL' });
    expect(focusAsset).toHaveBeenCalledWith('CNC-A01');
    expect(focusSpace).not.toHaveBeenCalled();
  });

  it('focuses the space for a location-only command', () => {
    const focusSpace = vi.fn();
    useFactoryStore.setState({ focusSpace } as never);
    applySpatialFocus({ zoneId: 'MACHINING_HALL' });
    expect(focusSpace).toHaveBeenCalledWith('MACHINING_HALL');
  });
});
