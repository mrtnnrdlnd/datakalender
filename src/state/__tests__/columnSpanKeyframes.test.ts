import { describe, expect, it } from 'vitest';
import type { ColumnSpanKeyframe } from '../../core/schema';
import { columnSpanKeyframeAtZoom, upsertColumnSpanKeyframe } from '../columnSpanKeyframes';

describe('upsertColumnSpanKeyframe', () => {
  it('lägger till nivån vid aktuell zoom och sorterar listan', () => {
    const keyframes: ColumnSpanKeyframe[] = [
      { zoom: 1, span: '7d' },
      { zoom: 3, span: '1h' },
    ];

    expect(upsertColumnSpanKeyframe(keyframes, 2, '1d')).toEqual([
      { zoom: 1, span: '7d' },
      { zoom: 2, span: '1d' },
      { zoom: 3, span: '1h' },
    ]);
  });

  it('uppdaterar en sparad nivå i stället för att lägga till en dubblett', () => {
    const keyframes: ColumnSpanKeyframe[] = [{ zoom: 1.6, span: '7d' }];

    const result = upsertColumnSpanKeyframe(keyframes, 1.62, '24h');

    expect(result).toEqual([{ zoom: 1.6, span: '24h' }]);
  });

  it('skapar en lista när ingen finns och rundar av zoomen', () => {
    expect(upsertColumnSpanKeyframe(undefined, 2.3456, '45m')).toEqual([
      { zoom: 2.35, span: '45m' },
    ]);
  });

  it('ändrar inte den ursprungliga listan', () => {
    const keyframes: ColumnSpanKeyframe[] = [{ zoom: 1, span: '7d' }];
    const before = structuredClone(keyframes);

    upsertColumnSpanKeyframe(keyframes, 1, '1d');

    expect(keyframes).toEqual(before);
  });
});

describe('columnSpanKeyframeAtZoom', () => {
  it('hittar en nivå inom zoomtoleransen', () => {
    const keyframes: ColumnSpanKeyframe[] = [{ zoom: 1.6, span: '45m' }];

    expect(columnSpanKeyframeAtZoom(keyframes, 1.58)).toEqual({ zoom: 1.6, span: '45m' });
    expect(columnSpanKeyframeAtZoom(keyframes, 2)).toBeUndefined();
    expect(columnSpanKeyframeAtZoom(undefined, 1)).toBeUndefined();
  });
});
