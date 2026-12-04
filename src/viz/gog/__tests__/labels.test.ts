import { describe, expect, it } from 'vitest';
import { COLUMN_STEPS, DEFAULT_COLUMN_STEP, type ColumnSpanUnit } from '../../columnScale';
import { wheelLabelPlan } from '../../labelPlan';
import { computeWheelLabelLayout, dayLabelText, primaryLabelText } from '../labels';

// Grov men konsekvent bredd för versaler: 0.62 em per tecken.
const measure = (text: string, fontPx: number) => text.length * fontPx * 0.62;

const planFor = (unit: ColumnSpanUnit, count: number, spanDays = 365, zoom = 1) =>
  wheelLabelPlan({
    zoom,
    step: COLUMN_STEPS.find((step) => step.unit === unit && step.count === count)!,
    spanDays,
  });

const layoutAt = (columnWidth: number, radius: number, zoom = 1) =>
  computeWheelLabelLayout({
    plan: wheelLabelPlan({ zoom, step: DEFAULT_COLUMN_STEP, spanDays: 365 }),
    columnWidth,
    radius,
    zoom,
    primaryGapColumns: 1,
    dayGapColumns: 1,
    weekGapColumns: 1,
    monthGapColumns: 4,
    measure,
  });

describe('Etiketter innanför kalenderbandet', () => {
  it('lämnar veckosiffror, månadsnamn och årtal i fred när det finns marginal', () => {
    const layout = layoutAt(30, 200);

    expect(layout.primaryAlpha).toBe(1);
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

  it('tonar bort primäretiketterna innan månaderna når deras plats', () => {
    const fading = layoutAt(16.83, 100);

    expect(fading.primaryAlpha).toBeGreaterThan(0);
    expect(fading.primaryAlpha).toBeLessThan(1);
    // Primäretiketterna står på -9; månadstexten får inte nå dit medan de syns.
    expect(fading.monthY).toBeLessThan(-17);
  });

  it('stannar vid bandets innerkant när det är som trängst', () => {
    const tight = layoutAt(7.36, 61.6);

    expect(tight.primaryAlpha).toBe(0);
    expect(tight.monthY).toBeCloseTo(-(tight.monthFont * 0.5 + 4), 6);
    expect(tight.yearY).toBeCloseTo(tight.monthY - 16, 6);
  });

  it('lägger veckodagarna innanför primärraden när rutorna är minuter', () => {
    const plan = planFor('minute', 15, 30);
    const layout = computeWheelLabelLayout({
      plan,
      columnWidth: 30,
      radius: 200,
      zoom: 1,
      primaryGapColumns: 4,
      dayGapColumns: 96,
      weekGapColumns: 672,
      monthGapColumns: 2688,
      measure,
    });

    expect(layout.showDay).toBe(true);
    expect(layout.primaryY).toBeCloseTo(-9, 6);
    expect(layout.dayY).toBeCloseTo(-24, 6);
    expect(layout.monthY).toBeCloseTo(-40, 6);
    expect(layout.yearY).toBeCloseTo(-56, 6);
    expect(layout.dayAlpha).toBe(1);
  });

  it('ger veckonumret en egen rad när primären är veckodag', () => {
    const plan = planFor('hour', 24, 90);
    const layout = computeWheelLabelLayout({
      plan,
      columnWidth: 22,
      radius: 200,
      zoom: 1,
      primaryGapColumns: 1,
      dayGapColumns: 1,
      weekGapColumns: 7,
      monthGapColumns: 28,
      measure,
    });

    expect(layout.showWeek).toBe(true);
    expect(layout.showDay).toBe(false);
    expect(layout.weekY).toBeCloseTo(-24, 6);
    expect(layout.monthY).toBeCloseTo(-40, 6);
    expect(layout.weekAlpha).toBe(1);
  });

  it('visar varannan veckodag när varje dygnskolumn är smal', () => {
    const plan = planFor('hour', 24, 90);
    const layout = computeWheelLabelLayout({
      plan,
      columnWidth: 10,
      radius: Infinity,
      zoom: 1,
      primaryGapColumns: 1,
      dayGapColumns: 1,
      weekGapColumns: 7,
      monthGapColumns: 28,
      measure,
    });

    expect(layout.primaryStride).toBe(2);
    expect(layout.primaryAlpha).toBeGreaterThan(0);
  });
});

describe('wheelLabelPlan', () => {
  it('väljer alltid en enhet grövre än rutorna', () => {
    expect(planFor('day', 7)).toMatchObject({ primaryUnit: 'week', primaryBoundary: 'week' });
    expect(planFor('day', 1)).toMatchObject({ primaryUnit: 'week', primaryBoundary: 'week' });
    expect(planFor('hour', 24)).toMatchObject({
      primaryUnit: 'weekday',
      primaryBoundary: 'column',
    });
    expect(planFor('hour', 1)).toMatchObject({ primaryUnit: 'weekday', primaryBoundary: 'day' });
    expect(planFor('minute', 60)).toMatchObject({ primaryUnit: 'hour', primaryBoundary: 'column' });
    expect(planFor('minute', 5)).toMatchObject({ primaryUnit: 'hour', primaryBoundary: 'hour' });
    expect(planFor('second', 60)).toMatchObject({
      primaryUnit: 'minute',
      primaryBoundary: 'column',
    });
    expect(planFor('second', 15)).toMatchObject({
      primaryUnit: 'minute',
      primaryBoundary: 'minute',
    });
  });

  it('visar en veckodagsrad bara när rutorna är minuter', () => {
    expect(planFor('day', 1, 90).showDay).toBe(false);
    expect(planFor('hour', 24, 90).showDay).toBe(false);
    expect(planFor('hour', 1, 90).showDay).toBe(false);
    expect(planFor('minute', 5, 1 / 24).showDay).toBe(false);
    expect(planFor('minute', 5, 30).showDay).toBe(true);
    expect(planFor('second', 15, 30).showDay).toBe(false);
  });

  it('ger veckonummer en egen rad när primären är veckodag', () => {
    expect(planFor('hour', 24, 90).showWeek).toBe(true);
    expect(planFor('hour', 1, 90).showWeek).toBe(true);
    expect(planFor('hour', 24, 1).showWeek).toBe(false);
    expect(planFor('minute', 15, 90).showWeek).toBe(false);
    expect(planFor('day', 1, 90).showWeek).toBe(false);
  });

  it('reserverar mindre plats för korta perioder', () => {
    const short = planFor('minute', 5, 1 / 24);
    const year = planFor('minute', 5, 365);

    expect(short.showMonth).toBe(false);
    expect(short.showYear).toBe(false);
    expect(short.reserve).toBeLessThan(year.reserve);
  });
});

describe('primaryLabelText', () => {
  const monday = Date.UTC(2026, 0, 5);
  const morning = Date.UTC(2026, 0, 5, 9, 7, 3);

  it('visar veckonummer bara vid veckostart', () => {
    expect(primaryLabelText('week', monday, true)).toBe('2');
    expect(primaryLabelText('week', monday, false)).toBeNull();
  });

  it('visar veckodag, timme, minut och sekund', () => {
    expect(primaryLabelText('weekday', morning, true)).toBe('MÅ');
    expect(primaryLabelText('weekday', morning, false)).toBe('MÅ');
    expect(primaryLabelText('weekday', Date.UTC(2026, 0, 4), false)).toBe('SÖ');
    expect(primaryLabelText('hour', morning, false)).toBe('09');
    expect(primaryLabelText('minute', morning, false)).toBe('07');
    expect(primaryLabelText('second', morning, false)).toBe('03');
  });

  it('lägger veckonumret efter veckodagen på måndagar', () => {
    expect(dayLabelText(morning, true)).toBe('MÅ 2');
    expect(dayLabelText(morning, false)).toBe('MÅ');
  });
});
