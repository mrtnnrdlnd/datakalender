import { describe, expect, it } from 'vitest';
import type { ColumnUnitKeyframe } from '../../core/schema';
import { columnKeyframeAtZoom, upsertColumnKeyframe } from '../columnKeyframes';

describe('upsertColumnKeyframe', () => {
  it('lägger till nivån vid aktuell zoom och sorterar listan', () => {
    const keyframes: ColumnUnitKeyframe[] = [
      { zoom: 1, unit: 'week' },
      { zoom: 3, unit: 'hour' },
    ];

    expect(upsertColumnKeyframe(keyframes, 2, 'day')).toEqual([
      { zoom: 1, unit: 'week' },
      { zoom: 2, unit: 'day' },
      { zoom: 3, unit: 'hour' },
    ]);
  });

  it('uppdaterar en sparad nivå i stället för att lägga till en dubblett', () => {
    const keyframes: ColumnUnitKeyframe[] = [{ zoom: 1.6, unit: 'week' }];

    const result = upsertColumnKeyframe(keyframes, 1.62, 'day');

    expect(result).toEqual([{ zoom: 1.6, unit: 'day' }]);
  });

  it('skapar en lista när ingen finns och rundar av zoomen', () => {
    expect(upsertColumnKeyframe(undefined, 2.3456, 'hour')).toEqual([{ zoom: 2.35, unit: 'hour' }]);
  });

  it('ändrar inte den ursprungliga listan', () => {
    const keyframes: ColumnUnitKeyframe[] = [{ zoom: 1, unit: 'week' }];
    const before = structuredClone(keyframes);

    upsertColumnKeyframe(keyframes, 1, 'day');

    expect(keyframes).toEqual(before);
  });
});

describe('columnKeyframeAtZoom', () => {
  it('hittar en nivå inom zoomtoleransen', () => {
    const keyframes: ColumnUnitKeyframe[] = [{ zoom: 1.6, unit: 'day' }];

    expect(columnKeyframeAtZoom(keyframes, 1.58)).toEqual({ zoom: 1.6, unit: 'day' });
    expect(columnKeyframeAtZoom(keyframes, 2)).toBeUndefined();
    expect(columnKeyframeAtZoom(undefined, 1)).toBeUndefined();
  });
});
