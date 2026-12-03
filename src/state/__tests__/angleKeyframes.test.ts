import { describe, expect, it } from 'vitest';
import type { AngleKeyframe } from '../../core/schema';
import { keyframeAtZoom, normalizeAngle, upsertAngleKeyframe } from '../angleKeyframes';

describe('normalizeAngle', () => {
  it('håller vinkeln i intervallet 0–360', () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(90)).toBe(90);
    expect(normalizeAngle(360)).toBe(0);
    expect(normalizeAngle(-90)).toBe(270);
    expect(normalizeAngle(450)).toBe(90);
  });
});

describe('upsertAngleKeyframe', () => {
  it('lägger till nivån vid aktuell zoom och sorterar listan', () => {
    const keyframes: AngleKeyframe[] = [
      { zoom: 1, angle: 180 },
      { zoom: 3, angle: 90 },
    ];

    expect(upsertAngleKeyframe(keyframes, 2, 45)).toEqual([
      { zoom: 1, angle: 180 },
      { zoom: 2, angle: 45 },
      { zoom: 3, angle: 90 },
    ]);
  });

  it('uppdaterar en sparad nivå i stället för att lägga till en dubblett', () => {
    const keyframes: AngleKeyframe[] = [{ zoom: 1.6, angle: 180 }];

    const result = upsertAngleKeyframe(keyframes, 1.62, 270);

    expect(result).toEqual([{ zoom: 1.6, angle: 270 }]);
  });

  it('skapar en lista när ingen finns och rundar av zoomen', () => {
    expect(upsertAngleKeyframe(undefined, 2.3456, 90.4)).toEqual([{ zoom: 2.35, angle: 90 }]);
  });

  it('ändrar inte den ursprungliga listan', () => {
    const keyframes: AngleKeyframe[] = [{ zoom: 1, angle: 180 }];
    const before = structuredClone(keyframes);

    upsertAngleKeyframe(keyframes, 1, 90);

    expect(keyframes).toEqual(before);
  });
});

describe('keyframeAtZoom', () => {
  it('hittar en nivå inom zoomtoleransen', () => {
    const keyframes: AngleKeyframe[] = [{ zoom: 1.6, angle: 180 }];

    expect(keyframeAtZoom(keyframes, 1.58)).toEqual({ zoom: 1.6, angle: 180 });
    expect(keyframeAtZoom(keyframes, 2)).toBeUndefined();
    expect(keyframeAtZoom(undefined, 1)).toBeUndefined();
  });
});
