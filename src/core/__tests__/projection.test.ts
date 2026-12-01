import { describe, expect, it } from 'vitest';
import type { CalendarSpec } from '../schema';
import {
  computeCurvature,
  computeDragDeltaDays,
  computeTimeScrollDeltaMs,
  computeWheelZoomTarget,
  computeZoomCenterTime,
  getBendingGeometry,
  MAX_ZOOM,
  MIN_ZOOM,
  parseWheelSpanDays,
  projectPoint,
  resolveBreakAngle,
  unprojectPoint,
  WHEEL_SPAN_DAYS,
} from '../../viz/projection';

describe('Bending year wheel projection & rotation', () => {
  it('inverterar polär projektion exakt vid årshjulsläge (zoom = 1.0, k = 1)', () => {
    const geom = getBendingGeometry(400, 800, { zoom: 1.0 });
    expect(geom.curvature).toBe(1);
    expect(geom.isPolar).toBe(true);

    const p = projectPoint(45, 30, geom);
    const inv = unprojectPoint(p.sx, p.sy, geom);
    expect(inv).not.toBeNull();
    expect(inv!.x).toBeCloseTo(45, 4);
    expect(inv!.y).toBeCloseTo(30, 4);
  });

  it('roterar hjulet vinkeltroget runt centrum vid drag både upptill och nedtill', () => {
    const geom = getBendingGeometry(400, 800, { zoom: 1.0 });
    const dTop = computeDragDeltaDays(200, 250, 220, 250, geom);
    const dBottom = computeDragDeltaDays(200, 550, 180, 550, geom);

    expect(dTop).toBeLessThan(0);
    expect(dBottom).toBeCloseTo(dTop, 5);
  });

  it('vrider inte kalendern vid zoom i centrumhålet eller vid utzoomning', () => {
    const MS_PER_DAY = 86_400_000;
    const t0 = Date.UTC(2026, 5, 15);

    let t = t0;
    for (let step = 0; step < 20; step++) {
      const z0 = 1.0 + step * 0.1;
      const z1 = z0 + 0.1;
      t = computeZoomCenterTime(t, z0, z1, 202, 412, 400, 800, MS_PER_DAY);
    }
    expect(t).toBe(t0);

    let tRing = t0;
    for (let step = 0; step < 20; step++) {
      const z0 = 1.0 + step * 0.1;
      const z1 = z0 + 0.1;
      tRing = computeZoomCenterTime(tRing, z0, z1, 260, 480, 400, 800, MS_PER_DAY);
    }
    expect(Math.abs((tRing - t0) / MS_PER_DAY)).toBeLessThan(90);
    // Punkten ligger långt från centerTime vid zoom 1, så mitten får följa den
    // upp till ett kvarts år medan hjulet rätas ut.

    const tOut = computeZoomCenterTime(tRing, 3.0, 1.0, 260, 480, 400, 800, MS_PER_DAY);
    expect(tOut).toBe(tRing);

    expect(computeCurvature(1.0)).toBe(1);
    expect(computeCurvature(3.5)).toBe(0);
  });
});

describe('Hjulets period, upprullning och brytning', () => {
  it('tolkar perioder', () => {
    expect(parseWheelSpanDays(undefined)).toBe(WHEEL_SPAN_DAYS);
    expect(parseWheelSpanDays('1d')).toBe(1);
    expect(parseWheelSpanDays('12h')).toBe(0.5);
    expect(parseWheelSpanDays('1w')).toBe(7);
    expect(parseWheelSpanDays('6mo')).toBe(180);
    expect(parseWheelSpanDays('1y')).toBe(WHEEL_SPAN_DAYS);
    expect(parseWheelSpanDays('nope')).toBe(WHEEL_SPAN_DAYS);
  });

  it('visar ett dygn som 24 timkolumner och zoomar in dem', () => {
    const base = getBendingGeometry(
      400,
      800,
      { zoom: 1 },
      { columnUnit: 'hour', span: '1d' }
    );
    const zoomed = getBendingGeometry(
      400,
      800,
      { zoom: MAX_ZOOM },
      { columnUnit: 'hour', span: '1d' }
    );

    expect(base.columnsAround).toBe(24);
    expect(zoomed.columnWidth).toBeGreaterThan(base.columnWidth);
  });

  it('låter unrollStart/unrollEnd styra när hjulet öppnas', () => {
    expect(computeCurvature(1.8, 2, 3)).toBe(1);
    expect(computeCurvature(2.5, 2, 3)).toBeGreaterThan(0);
    expect(computeCurvature(2.5, 2, 3)).toBeLessThan(1);
    expect(computeCurvature(3.2, 2, 3)).toBe(0);
  });

  it('roterar hjulet så att brytningen hamnar på vald vinkel', () => {
    const geom = getBendingGeometry(
      400,
      800,
      { zoom: 1 },
      { columnUnit: 'week', breakAngle: 90 }
    );
    expect(geom.rotation).toBeCloseTo(-Math.PI / 2, 6);

    const p = projectPoint(0, 0, geom);
    expect(p.sx).toBeLessThan(geom.cx);

    const inv = unprojectPoint(p.sx, p.sy, geom);
    expect(inv).not.toBeNull();
    expect(inv!.x).toBeCloseTo(0, 4);
    expect(inv!.y).toBeCloseTo(0, 4);
  });

  it('behåller standardbrytningen nederst', () => {
    const geom = getBendingGeometry(400, 800, { zoom: 1 });
    expect(geom.rotation).toBe(0);
  });

  it('interpolerar brytningsvinkeln per zoom', () => {
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      breakAngleByZoom: [
        { zoom: 1, angle: 180 },
        { zoom: 3, angle: 90 },
      ],
    };

    expect(resolveBreakAngle(calendar, 1)).toBeCloseTo(180, 6);
    expect(resolveBreakAngle(calendar, 2)).toBeCloseTo(135, 6);
    expect(resolveBreakAngle(calendar, 4)).toBeCloseTo(90, 6);
    expect(resolveBreakAngle({ columnUnit: 'week' }, 2)).toBe(180);
  });

  it('går kortaste vägen runt 360 grader', () => {
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      breakAngleByZoom: [
        { zoom: 1, angle: 350 },
        { zoom: 3, angle: 10 },
      ],
    };

    expect(resolveBreakAngle(calendar, 2)).toBeCloseTo(0, 6);
  });

  it('använder zoomens brytningsvinkel i geometrin', () => {
    const geom = getBendingGeometry(
      400,
      800,
      { zoom: 2 },
      {
        columnUnit: 'week',
        breakAngleByZoom: [
          { zoom: 1, angle: 180 },
          { zoom: 3, angle: 90 },
        ],
      }
    );

    expect(geom.rotation).toBeCloseTo(((135 - 180) * Math.PI) / 180, 5);
  });
});

describe('Kalendergranularitet', () => {
  const MS_PER_DAY = 86_400_000;
  const MS_PER_HOUR = 3_600_000;

  it('vecka har 7 ringar, dag och timme har 1 ring', () => {
    const week = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'week' });
    expect(week.rings).toBe(7);
    expect(week.columnMs).toBe(7 * MS_PER_DAY);
    expect(week.cellMs).toBe(MS_PER_DAY);

    const day = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'day' });
    expect(day.rings).toBe(1);
    expect(day.columnMs).toBe(MS_PER_DAY);
    expect(day.cellMs).toBe(MS_PER_DAY);
    expect(day.columnsAround).toBe(368);

    const hour = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'hour' });
    expect(hour.rings).toBe(1);
    expect(hour.columnMs).toBe(MS_PER_HOUR);
    expect(hour.cellMs).toBe(MS_PER_HOUR);
    expect(hour.columnsAround).toBe(368 * 24);
    expect(hour.pixelsPerDay).toBeCloseTo(hour.columnWidth * 24, 6);
  });

  it('zoomar ut till ett årshjul oavsett kolumnenhet', () => {
    const wheel = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'week' });
    const day = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'day' });
    const hour = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'hour' });

    expect(wheel.columnsAround).toBeCloseTo(368 / 7, 6);
    expect(day.columnsAround * day.columnWidth).toBeCloseTo(
      wheel.columnsAround * wheel.columnWidth,
      6
    );
    expect(hour.columnsAround * hour.columnWidth).toBeCloseTo(
      wheel.columnsAround * wheel.columnWidth,
      6
    );
  });

  it('ger läsbara celler vid maxzoom för alla enheter', () => {
    const base = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'week' });
    const wheel = getBendingGeometry(400, 800, { zoom: MAX_ZOOM }, { columnUnit: 'week' });
    const day = getBendingGeometry(400, 800, { zoom: MAX_ZOOM }, { columnUnit: 'day' });
    const hour = getBendingGeometry(400, 800, { zoom: MAX_ZOOM }, { columnUnit: 'hour' });

    // Linjär skalning: maxzoom ger MAX_ZOOM gånger större celler.
    expect(wheel.columnWidth).toBeCloseTo(base.columnWidth * MAX_ZOOM, 6);
    expect(day.columnWidth).toBeCloseTo(wheel.columnWidth, 6);
    expect(hour.columnWidth).toBeCloseTo(wheel.columnWidth, 6);
  });

  it('lämnar plats åt grafspåret även vid maxzoom', () => {
    for (const [width, height] of [
      [400, 800],
      [1280, 720],
      [1440, 900]
    ] as const) {
      const geom = getBendingGeometry(width, height, { zoom: MAX_ZOOM }, { columnUnit: 'week' });
      const band = geom.calThickness + geom.plotThickness;
      expect(geom.plotThickness / band).toBeGreaterThan(0.15);
    }
  });

  it('behåller veckogeometrin oförändrad', () => {
    const explicit = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'week' });
    const fallback = getBendingGeometry(400, 800, { zoom: 1 });

    expect(explicit.rings).toBe(fallback.rings);
    expect(explicit.calThickness).toBeCloseTo(fallback.calThickness, 6);
    expect(explicit.pixelsPerDay).toBeCloseTo(fallback.pixelsPerDay, 6);
  });

  it('håller cellerna kvadratiska när man zoomar', () => {
    for (const columnUnit of ['week', 'day', 'hour'] as const) {
      for (const zoom of [1, 1.8, 3.2, MAX_ZOOM]) {
        const geom = getBendingGeometry(400, 800, { zoom }, { columnUnit });
        expect(geom.calThickness / geom.rings).toBeCloseTo(geom.columnWidth, 6);
      }
    }
  });

  it('fyller skärmen mer och mer utan att klippa överkanten', () => {
    let previousBand = 0;
    for (const zoom of [1, 1.2, 1.5, 1.8, 2.2, 2.6, 3.2, MAX_ZOOM]) {
      const geom = getBendingGeometry(400, 800, { zoom }, { columnUnit: 'week' });
      const band = geom.calThickness + geom.plotThickness;

      expect(band).toBeGreaterThanOrEqual(previousBand - 1e-6);
      previousBand = band;

      const top = projectPoint(0, band, geom);
      expect(top.sy).toBeGreaterThanOrEqual(800 * 0.02 - 1e-6);
      expect(top.sy).toBeLessThanOrEqual(800);
    }

    expect(previousBand).toBeGreaterThan(800 * 0.8);
  });
});

describe('Zoom- och tidspanorering', () => {
  const MS_PER_DAY = 86_400_000;

  it('anpassar mushjulets zoomsteg efter zoomnivån', () => {
    const stepAt1 = computeWheelZoomTarget(1, -100) - 1;
    const stepAt4 = computeWheelZoomTarget(4, -100) - 4;

    expect(stepAt1).toBeGreaterThan(0);
    expect(stepAt1).toBeGreaterThan(stepAt4);
    expect(computeWheelZoomTarget(2, 100)).toBeLessThan(2);
    expect(computeWheelZoomTarget(MAX_ZOOM, -100)).toBe(MAX_ZOOM);
    expect(computeWheelZoomTarget(MIN_ZOOM, 100)).toBe(MIN_ZOOM);
  });

  it('ger större zoomsteg för större scroll-delta', () => {
    expect(computeWheelZoomTarget(2, -250)).toBeGreaterThan(computeWheelZoomTarget(2, -100));
    expect(computeWheelZoomTarget(2, 0)).toBe(2);
  });

  it('dämpar tidspanoreringen när cellerna är små', () => {
    const week = getBendingGeometry(400, 800, { zoom: 1 });
    const day = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'day' });
    const hour = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'hour' });
    const dayZoomed = getBendingGeometry(400, 800, { zoom: 6 }, { columnUnit: 'day' });

    const weekDelta = Math.abs(computeTimeScrollDeltaMs(100, week));
    const dayDelta = Math.abs(computeTimeScrollDeltaMs(100, day));
    const hourDelta = Math.abs(computeTimeScrollDeltaMs(100, hour));

    expect(dayDelta).toBeLessThan(weekDelta);
    expect(hourDelta).toBeLessThan(dayDelta);

    // Stor cell (< referensen) ger dämpning, stor cell vid maxzoom ger 1:1.
    expect(dayDelta).toBeCloseTo(
      (100 / day.pixelsPerDay) * MS_PER_DAY * (day.columnWidth / day.referenceColumnWidth),
      6
    );
    expect(Math.abs(computeTimeScrollDeltaMs(100, dayZoomed))).toBeCloseTo(
      (100 / dayZoomed.pixelsPerDay) * MS_PER_DAY,
      6
    );
  });
});
