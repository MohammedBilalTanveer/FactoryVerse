import { describe, expect, it } from 'vitest';
import { FIRST_FLOOR_ID, multiFloorAssets, multiFloorLayout } from './fixtures.multifloor';

describe('multi-floor fixture', () => {
  const assets = multiFloorAssets();
  const layout = multiFloorLayout(assets);

  it('has consistent references', () => {
    const nodes = new Set(layout.navNodes.map((n) => n.id));
    for (const e of layout.navEdges) {
      expect(nodes.has(e.from), e.from).toBe(true);
      expect(nodes.has(e.to), e.to).toBe(true);
    }
    const floors = new Set(layout.floors!.map((f) => f.id));
    for (const s of layout.spaces!) expect(floors.has(s.floorId), s.id).toBe(true);
    for (const a of assets) expect(layout.spaces!.some((s) => s.id === a.spaceId), a.assetId).toBe(true);
  });

  it('places CNC-C03 inside the First Floor Testing Room', () => {
    const c03 = assets.find((a) => a.assetId === 'CNC-C03')!;
    const room = layout.spaces!.find((s) => s.id === c03.spaceId)!;
    expect(room.floorId).toBe(FIRST_FLOOR_ID);
    const g = room.geometry as { x0: number; z0: number; x1: number; z1: number };
    expect(c03.position.x).toBeGreaterThan(g.x0);
    expect(c03.position.x).toBeLessThan(g.x1);
    expect(c03.position.z).toBeGreaterThan(g.z0);
    expect(c03.position.z).toBeLessThan(g.z1);
  });

  it('connects the floors only through stairs and the lift', () => {
    const vertical = layout.navEdges.filter((e) => e.type === 'STAIRS' || e.type === 'ELEVATOR');
    expect(vertical.map((e) => e.structuralElementId).sort()).toEqual(['LIFT_1', 'STAIR_A']);
  });
});
