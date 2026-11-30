import { describe, expect, it } from 'vitest';
import { computeWheelLabelLayout } from '../marks.canvas';

// Grov men konsekvent bredd för versaler: 0.62 em per tecken.
const measure = (text: string, fontPx: number) => text.length * fontPx * 0.62;

const layoutAt = (columnWidth: number, radius: number, zoom = 1) =>
  computeWheelLabelLayout({ columnWidth, radius, zoom, weekNumberSpanColumns: 1, measure });

describe('Etiketter innanför kalenderbandet', () => {
  it('lämnar veckosiffror, månadsnamn och årtal i fred när det finns marginal', () => {
    const layout = layoutAt(30, 200);

    expect(layout.weekAlpha).toBe(1);
    expect(layout.monthY).toBeCloseTo(-24, 6);
    expect(layout.yearY).toBeCloseTo(-40, 6);
  });

  it('glider ut månaderna gradvis i stället för att hoppa', () => {
    const halfway = layoutAt(15.88, 100);

    expect(halfway.monthY).toBeGreaterThan(-24);
    expect(halfway.monthY).toBeLessThan(-(halfway.monthFont * 0.5 + 4));
    // Årtalet följer med månaderna hela vägen.
    expect(halfway.yearY).toBeCloseTo(halfway.monthY - 16, 6);
  });

  it('tonar bort veckosiffrorna innan månaderna når deras plats', () => {
    const fading = layoutAt(16.83, 100);

    expect(fading.weekAlpha).toBeGreaterThan(0);
    expect(fading.weekAlpha).toBeLessThan(1);
    // Veckosiffrorna står på -9; månadstexten får inte nå dit medan den syns.
    expect(fading.monthY).toBeLessThan(-17);
  });

  it('stannar vid bandets innerkant när det är som trängst', () => {
    const tight = layoutAt(7.36, 61.6);

    expect(tight.weekAlpha).toBe(0);
    expect(tight.monthY).toBeCloseTo(-(tight.monthFont * 0.5 + 4), 6);
    expect(tight.yearY).toBeCloseTo(tight.monthY - 16, 6);
  });
});
