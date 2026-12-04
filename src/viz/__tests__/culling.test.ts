import { describe, expect, it } from 'vitest';
import { DEFAULT_CULLING, resolveCulling } from '../culling';

describe('resolveCulling', () => {
  it('behåller de tidigare gränserna vid standardvärdet', () => {
    expect(resolveCulling(DEFAULT_CULLING)).toEqual({
      marginColumns: 3,
      marginPx: 60,
      minCellSize: 2.5,
      minLabelCellSize: 6,
      motionMaxCells: 2500,
      polarCellBudget: 12000,
      cellCountBudget: 4000,
    });
  });

  it('klipper bort mer när värdet ökar', () => {
    const none = resolveCulling(0);
    const max = resolveCulling(1);

    expect(none.marginColumns).toBeGreaterThan(max.marginColumns);
    expect(none.marginPx).toBeGreaterThan(max.marginPx);
    expect(none.minCellSize).toBeLessThan(max.minCellSize);
    expect(none.minLabelCellSize).toBeLessThan(max.minLabelCellSize);
    expect(none.motionMaxCells).toBeGreaterThan(max.motionMaxCells);
    expect(none.polarCellBudget).toBeGreaterThan(max.polarCellBudget);
    expect(none.cellCountBudget).toBeGreaterThan(max.cellCountBudget);
    expect(max.marginColumns).toBe(0);
    expect(max.marginPx).toBe(0);
  });

  it('klämmer värdet till [0, 1] och klarar odefinierat', () => {
    expect(resolveCulling(-1)).toEqual(resolveCulling(0));
    expect(resolveCulling(2)).toEqual(resolveCulling(1));
    expect(resolveCulling(Number.NaN)).toEqual(resolveCulling(DEFAULT_CULLING));
  });
});
