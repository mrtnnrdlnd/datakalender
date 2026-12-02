import { describe, expect, it } from 'vitest';
import { clamp, clamp01 } from '../math';

describe('clamp', () => {
  it('begränsar till intervallet', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(42, 0, 10)).toBe(10);
  });

  it('behåller gränsvärdena och negativa intervall', () => {
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(10, 0, 10)).toBe(10);
    expect(clamp(-5, -10, -1)).toBe(-5);
    expect(clamp(0, -10, -1)).toBe(-1);
  });

  it('ger NaN för NaN i stället för att dölja felet', () => {
    expect(clamp(Number.NaN, 0, 1)).toBeNaN();
  });

  it('hanterar oändligheter', () => {
    expect(clamp(Infinity, 0, 1)).toBe(1);
    expect(clamp(-Infinity, 0, 1)).toBe(0);
  });
});

describe('clamp01', () => {
  it('begränsar till 0–1', () => {
    expect(clamp01(0.25)).toBe(0.25);
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
  });
});
