import { describe, expect, it } from 'vitest';
import {
  MAX_INERTIA_PX_PER_FRAME,
  MIN_INERTIA_PX_PER_FRAME,
  NOMINAL_FRAME_MS,
  inertiaVelocityBounds,
  stepInertia,
} from '../inertia';

/** Simulerar tröghetsloopen: hur långt (px) ett svep på `pxPerMs` rullar. */
function coastPixels(pixelsPerDay: number, pxPerMs: number): number {
  let velocity = pxPerMs / pixelsPerDay;
  let pixels = 0;
  for (let frame = 0; frame < 1000; frame++) {
    const step = stepInertia(velocity, NOMINAL_FRAME_MS, pixelsPerDay);
    if (step.stop) break;
    pixels += Math.abs(step.deltaDays) * pixelsPerDay;
    velocity = step.nextVelocity;
  }
  return pixels;
}

describe('inertiaVelocityBounds', () => {
  it('stoppar först när rörelsen är under en halv pixel per frame', () => {
    for (const pixelsPerDay of [1, 500, 48_000]) {
      const { min } = inertiaVelocityBounds(pixelsPerDay);
      expect(min * NOMINAL_FRAME_MS * pixelsPerDay).toBeCloseTo(MIN_INERTIA_PX_PER_FRAME);
    }
  });

  it('ger samma glid i pixlar oavsett kolumnlängd', () => {
    const week = coastPixels(1, 1);
    const minute = coastPixels(48_000, 1);
    expect(week).toBeGreaterThan(100);
    expect(minute / week).toBeCloseTo(1, 1);
  });

  it('startar momentum även vid långsam rörelse på fina nivåer', () => {
    const pixelsPerDay = 48_000;
    const { min } = inertiaVelocityBounds(pixelsPerDay);
    expect(0.2 / pixelsPerDay).toBeGreaterThan(min);
    expect(coastPixels(pixelsPerDay, 0.2)).toBeGreaterThan(20);
  });

  it('begränsar hur långt en frame får hoppa', () => {
    const pixelsPerDay = 1;
    const { max } = inertiaVelocityBounds(pixelsPerDay);
    expect(max * NOMINAL_FRAME_MS * pixelsPerDay).toBeCloseTo(MAX_INERTIA_PX_PER_FRAME);
  });

  it('stoppar inte första framen bara för att dt är nästan noll', () => {
    const pixelsPerDay = 1.58;
    const { min } = inertiaVelocityBounds(pixelsPerDay);
    const firstFrame = stepInertia(min * 4, 1, pixelsPerDay);
    expect(firstFrame.stop).toBe(false);
    expect(firstFrame.deltaDays).toBeGreaterThan(0);
    // Under gränsen stannar den däremot, oavsett dt.
    expect(stepInertia(min * 0.9, NOMINAL_FRAME_MS, pixelsPerDay).stop).toBe(true);
  });

  it('klipper ett enskilt steg till maxrörelsen', () => {
    const pixelsPerDay = 1;
    const step = stepInertia(10, 1000, pixelsPerDay);
    expect(step.stop).toBe(false);
    expect(step.deltaDays * pixelsPerDay).toBeCloseTo(MAX_INERTIA_PX_PER_FRAME);
  });
});
