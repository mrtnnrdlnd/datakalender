import { describe, expect, it } from 'vitest';
import { font } from '../font';

describe('font', () => {
  it('bygger en CSS-fontsträng med appens typsnittsstack', () => {
    expect(font(600, 9)).toBe('600 9px ui-sans-serif, system-ui, sans-serif');
    expect(font(700, 10)).toBe('700 10px ui-sans-serif, system-ui, sans-serif');
  });

  it('klarar decimala storlekar', () => {
    expect(font(500, 11.5)).toBe('500 11.5px ui-sans-serif, system-ui, sans-serif');
  });
});
