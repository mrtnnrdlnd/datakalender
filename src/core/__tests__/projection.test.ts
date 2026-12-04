import { describe, expect, it } from 'vitest';
import type { CalendarSpec } from '../schema';
import {
  computeCurvature,
  computeDragDeltaDays,
  computeTimeScrollDeltaMs,
  computeWheelZoomTarget,
  getBendingGeometry,
  MAX_ZOOM,
  MIN_ZOOM,
  parseWheelSpanDays,
  projectPoint,
  resolveBreakAngle,
  resolveCameraAngle,
  resolveDataCellMs,
  rotateScreenPoint,
  unprojectPoint,
  viewCenterX,
  WHEEL_SPAN_DAYS,
} from '../../viz/projection';
import {
  COLUMN_STEPS,
  columnStepIndex,
  dominantColumnStep,
  formatColumnSpan,
  formatColumnSpanValue,
  parseColumnSpan,
  resolveColumnScale,
} from '../../viz/columnScale';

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
    const base = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'hour', span: '1d' });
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
    expect(computeCurvature(1.0)).toBe(1);
    expect(computeCurvature(3.5)).toBe(0);
    expect(computeCurvature(1.8, 2, 3)).toBe(1);
    expect(computeCurvature(2.5, 2, 3)).toBeGreaterThan(0);
    expect(computeCurvature(2.5, 2, 3)).toBeLessThan(1);
    expect(computeCurvature(3.2, 2, 3)).toBe(0);
  });

  it('roterar hjulet så att brytningen hamnar på vald vinkel', () => {
    const geom = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'week', breakAngle: 90 });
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

  it('interpolerar kameravinkeln per zoom och klämmer vid ändarna', () => {
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      cameraAngleByZoom: [
        { zoom: 1, angle: 0 },
        { zoom: 3, angle: 180 },
      ],
    };

    expect(resolveCameraAngle(calendar, 1)).toBeCloseTo(0, 6);
    expect(resolveCameraAngle(calendar, 2)).toBeCloseTo(90, 6);
    expect(resolveCameraAngle(calendar, 4)).toBeCloseTo(180, 6);
    expect(resolveCameraAngle({ columnUnit: 'week' }, 2)).toBe(0);
  });

  it('går kortaste vägen för kameravinkeln också', () => {
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      cameraAngleByZoom: [
        { zoom: 1, angle: 350 },
        { zoom: 3, angle: 10 },
      ],
    };

    expect(resolveCameraAngle(calendar, 2)).toBeCloseTo(0, 6);
  });

  it('panorerar tiden en fjärdedels period framåt vid 90 grader', () => {
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      cameraAngleByZoom: [{ zoom: MAX_ZOOM, angle: 90 }],
    };
    const geom = getBendingGeometry(400, 800, { zoom: MAX_ZOOM }, calendar);
    const quarterPx = viewCenterX(geom);

    // Tiden en fjärdedels period senare hamnar i vyens mitt …
    expect(quarterPx).toBeGreaterThan(0);
    const p = projectPoint(quarterPx, 0, geom);
    expect(p.sx).toBeCloseTo(geom.Xc, 4);
    expect(p.sy).toBeCloseTo(geom.Yc, 4);
    // … medan brytningen ligger kvar.
    expect(geom.rotation).toBe(0);

    const inv = unprojectPoint(p.sx, p.sy, geom);
    expect(inv).not.toBeNull();
    expect(inv!.x).toBeCloseTo(quarterPx, 4);
  });

  it('låter hjulet stå centrerat vid zoom 1 oavsett kameravinkel', () => {
    const base = getBendingGeometry(400, 800, { zoom: 1 });
    const turned = getBendingGeometry(
      400,
      800,
      { zoom: 1 },
      { columnUnit: 'week', cameraAngleByZoom: [{ zoom: 1, angle: 180 }] }
    );

    expect(turned.cameraRotation).toBeCloseTo(0, 6);
    expect(turned.panOffset).toBeCloseTo(0, 6);
    expect(turned.viewAnchor).toEqual(turned.viewCenter);

    const before = projectPoint(40, 20, base);
    const after = projectPoint(40, 20, turned);
    expect(after.sx).toBeCloseTo(before.sx, 6);
    expect(after.sy).toBeCloseTo(before.sy, 6);
  });

  it('roterar hela vyn så att veckorna går nedåt vid 90 grader', () => {
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      cameraAngleByZoom: [{ zoom: MAX_ZOOM, angle: 90 }],
    };
    const geom = getBendingGeometry(1200, 800, { zoom: MAX_ZOOM }, calendar);
    const midY = geom.calThickness / 2;
    const viewMid = projectPoint(viewCenterX(geom), midY, geom);

    const center = geom.viewCenter;
    const anchor = geom.viewAnchor;
    expect(geom.cameraRotation).toBeCloseTo(Math.PI / 2, 6);
    expect(viewMid.sx).toBeCloseTo(center.sx, 4);
    expect(viewMid.sy).toBeCloseTo(center.sy, 4);
    // Vid 90° ligger grafspåret på kamerans sida (till höger) och bandet
    // flyttas åt vänster, så att band + graf fyller bredden.
    expect(anchor.sx).toBeLessThan(center.sx);

    // Vyens +x (tiden framåt) pekar åt höger före rotationen och nedåt efter:
    const axisPoint = { sx: center.sx + 10, sy: center.sy };
    const rotated = rotateScreenPoint(axisPoint, geom);
    expect(rotated.sx).toBeCloseTo(anchor.sx, 6);
    expect(rotated.sy).toBeCloseTo(anchor.sy + 10, 6);

    const back = rotateScreenPoint(rotated, geom, true);
    expect(back.sx).toBeCloseTo(axisPoint.sx, 6);
    expect(back.sy).toBeCloseTo(axisPoint.sy, 6);
  });

  it('fyller bredden med band och graf när kameran står åt sidan', () => {
    const width = 400;
    const height = 868;
    const calendar: CalendarSpec = {
      columnUnit: 'hour',
      span: '1d',
      columnSpan: '1h',
      cameraAngleByZoom: [{ zoom: MAX_ZOOM, angle: 90 }],
    };
    const geom = getBendingGeometry(width, height, { zoom: MAX_ZOOM }, calendar);
    const midX = viewCenterX(geom);
    // Bandets yttre kant och grafens bortre kant ligger på var sin sida om
    // bandet; tillsammans ska de fylla bredden utan att klippas.
    const bandEdge = rotateScreenPoint(projectPoint(midX, 0, geom), geom);
    const plotEdge = rotateScreenPoint(
      projectPoint(midX, geom.calThickness + geom.plotThickness, geom),
      geom
    );

    expect(bandEdge.sx).toBeGreaterThanOrEqual(0);
    expect(plotEdge.sx).toBeLessThanOrEqual(width);
    expect(plotEdge.sx - bandEdge.sx).toBeGreaterThan(width * 0.85);
  });

  it('panorerar även den uträtade tidslinjen', () => {
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      cameraAngleByZoom: [{ zoom: MAX_ZOOM, angle: 180 }],
    };
    const geom = getBendingGeometry(400, 800, { zoom: MAX_ZOOM }, calendar);
    const halfPx = (geom.columnsAround * geom.columnWidth) / 2;

    const p = projectPoint(halfPx, 0, geom);
    expect(p.sx).toBeCloseTo(geom.Xc, 6);

    const inv = unprojectPoint(p.sx, p.sy, geom);
    expect(inv).not.toBeNull();
    expect(inv!.x).toBeCloseTo(halfPx, 4);
  });

  it('klipper bort en sektor vid brytningen', () => {
    const closed = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'week' });
    const gapped = getBendingGeometry(400, 800, { zoom: 1 }, { columnUnit: 'week', breakGap: 60 });

    expect(gapped.breakGap).toBeCloseTo(Math.PI / 3, 6);
    // Resten av hjulet behåller sin storlek; bara sektorn klipps bort.
    expect(gapped.R).toBeCloseTo(closed.R, 6);

    // En punkt mitt i gapet (nederst vid standardbrytningen) hör inte till hjulet.
    const bottom = { sx: gapped.cx, sy: gapped.cy + gapped.R };
    expect(unprojectPoint(bottom.sx, bottom.sy, gapped)).toBeNull();
    expect(unprojectPoint(bottom.sx, bottom.sy, closed)).not.toBeNull();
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
      [1440, 900],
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

  it('går genom stegen 10–1 dagar, 24–1 timmar, 60–1 minuter och 60–1 sekunder', () => {
    expect(COLUMN_STEPS).toHaveLength(10 + 24 + 60 + 60);
    expect(COLUMN_STEPS[0]).toMatchObject({
      unit: 'day',
      count: 10,
      rings: 10,
      cellMs: MS_PER_DAY,
      columnMs: 10 * MS_PER_DAY,
    });
    expect(COLUMN_STEPS[9]).toMatchObject({ unit: 'day', count: 1, rings: 1 });
    expect(COLUMN_STEPS[10]).toMatchObject({
      unit: 'hour',
      count: 24,
      rings: 24,
      cellMs: MS_PER_HOUR,
    });
    expect(COLUMN_STEPS[33]).toMatchObject({ unit: 'hour', count: 1, rings: 1 });
    expect(COLUMN_STEPS[34]).toMatchObject({
      unit: 'minute',
      count: 60,
      rings: 60,
      cellMs: 60_000,
    });
    expect(COLUMN_STEPS[93]).toMatchObject({ unit: 'minute', count: 1, rings: 1 });
    expect(COLUMN_STEPS[94]).toMatchObject({
      unit: 'second',
      count: 60,
      rings: 60,
      cellMs: 1_000,
    });
    expect(COLUMN_STEPS[153]).toMatchObject({ unit: 'second', count: 1, rings: 1 });
  });

  it('tolkar och formaterar kolumnlängder', () => {
    expect(parseColumnSpan('10d')).toMatchObject({ unit: 'day', count: 10 });
    expect(parseColumnSpan('7d')).toMatchObject({ unit: 'day', count: 7 });
    expect(parseColumnSpan('24h')).toMatchObject({ unit: 'hour', count: 24 });
    expect(parseColumnSpan('45m')).toMatchObject({ unit: 'minute', count: 45 });
    expect(parseColumnSpan('30s')).toMatchObject({ unit: 'second', count: 30 });
    expect(parseColumnSpan('1w')).toMatchObject({ unit: 'day', count: 7 });
    expect(parseColumnSpan('99d')).toMatchObject({ unit: 'day', count: 10 });
    expect(parseColumnSpan('nope')).toBeUndefined();

    const seven = parseColumnSpan('7d')!;
    const oneHour = parseColumnSpan('1h')!;
    const fortyFive = parseColumnSpan('45m')!;
    expect(columnStepIndex(seven)).toBe(3);
    expect(columnStepIndex(oneHour)).toBe(33);
    expect(columnStepIndex(fortyFive)).toBe(34 + 15);
    expect(formatColumnSpan(seven)).toBe('7 dagar');
    expect(formatColumnSpan(oneHour)).toBe('1 timme');
    expect(formatColumnSpan(fortyFive)).toBe('45 minuter');
    expect(formatColumnSpanValue(seven)).toBe('7d');
    expect(formatColumnSpanValue(fortyFive)).toBe('45m');
  });

  it('interpolerar genom kolumnstegen mellan zoomnivåerna', () => {
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      columnSpan: '7d',
      columnSpanByZoom: [{ zoom: 2, span: '1d' }],
    };

    expect(resolveColumnScale(calendar, 1)).toMatchObject({ t: 0 });
    expect(resolveColumnScale(calendar, 1).from).toMatchObject({ unit: 'day', count: 7 });
    expect(resolveColumnScale(calendar, 1.25).from).toMatchObject({ unit: 'day', count: 6 });
    expect(resolveColumnScale(calendar, 1.25).to).toMatchObject({ unit: 'day', count: 5 });
    expect(resolveColumnScale(calendar, 1.25).t).toBeCloseTo(0.5, 6);
    expect(resolveColumnScale(calendar, 1.5).from).toMatchObject({ unit: 'day', count: 4 });
    expect(resolveColumnScale(calendar, 2).from).toMatchObject({ unit: 'day', count: 1 });
    expect(resolveColumnScale(calendar, 4).from).toMatchObject({ unit: 'day', count: 1 });
  });

  it('går över från 1 dag till 24 timmar och väljer den dominanta kolumnen', () => {
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      columnSpan: '1d',
      columnSpanByZoom: [{ zoom: 2, span: '24h' }],
    };

    const mid = resolveColumnScale(calendar, 1.5);
    expect(mid.from).toMatchObject({ unit: 'day', count: 1, rings: 1 });
    expect(mid.to).toMatchObject({ unit: 'hour', count: 24, rings: 24 });
    expect(mid.t).toBeCloseTo(0.5, 6);
    expect(dominantColumnStep(calendar, 1.4).unit).toBe('day');
    expect(dominantColumnStep(calendar, 1.5).unit).toBe('hour');
  });

  it('använder zoomens kolumnlängd i geometrin', () => {
    const calendar: CalendarSpec = {
      columnUnit: 'week',
      columnSpan: '7d',
      columnSpanByZoom: [
        { zoom: 2, span: '1d' },
        { zoom: 3, span: '1h' },
      ],
    };

    const week = getBendingGeometry(400, 800, { zoom: 1 }, calendar);
    const mid = getBendingGeometry(400, 800, { zoom: 1.5 }, calendar);
    const day = getBendingGeometry(400, 800, { zoom: 2 }, calendar);
    const hour = getBendingGeometry(400, 800, { zoom: 3 }, calendar);

    expect(week).toMatchObject({ columnUnit: 'day', rings: 7, columnMs: 7 * MS_PER_DAY });
    expect(mid).toMatchObject({ columnUnit: 'day', rings: 4, columnMs: 4 * MS_PER_DAY });
    expect(day).toMatchObject({ columnUnit: 'day', rings: 1, columnMs: MS_PER_DAY });
    expect(hour).toMatchObject({ columnUnit: 'hour', rings: 1, columnMs: MS_PER_HOUR });
  });

  it('bygger rätt antal ringar för dygn, timmar, minuter och sekunder', () => {
    const tenDays = getBendingGeometry(
      400,
      800,
      { zoom: 1 },
      { columnUnit: 'week', columnSpan: '10d' }
    );
    const oneDay = getBendingGeometry(
      400,
      800,
      { zoom: 1 },
      { columnUnit: 'week', columnSpan: '1d' }
    );
    const hours = getBendingGeometry(
      400,
      800,
      { zoom: 1 },
      { columnUnit: 'week', columnSpan: '24h' }
    );
    const minutes = getBendingGeometry(
      400,
      800,
      { zoom: 1 },
      { columnUnit: 'week', columnSpan: '45m' }
    );
    const seconds = getBendingGeometry(
      400,
      800,
      { zoom: 1 },
      { columnUnit: 'week', columnSpan: '30s' }
    );

    expect(tenDays).toMatchObject({ columnUnit: 'day', rings: 10, cellMs: MS_PER_DAY });
    expect(oneDay).toMatchObject({ columnUnit: 'day', rings: 1, cellMs: MS_PER_DAY });
    expect(hours).toMatchObject({ columnUnit: 'hour', rings: 24, cellMs: MS_PER_HOUR });
    expect(minutes).toMatchObject({ columnUnit: 'minute', rings: 45, cellMs: 60_000 });
    expect(seconds).toMatchObject({ columnUnit: 'second', rings: 30, cellMs: 1_000 });
  });

  it('begränsar databuckets för fina kolumner över en lång period', () => {
    expect(resolveDataCellMs(1_000, { columnUnit: 'week', span: '1d' })).toBe(2_000);
    expect(resolveDataCellMs(1_000, { columnUnit: 'week', span: '1y' })).toBe(900_000);
    expect(resolveDataCellMs(MS_PER_HOUR, { columnUnit: 'week', span: '1y' })).toBe(MS_PER_HOUR);
    expect(resolveDataCellMs(MS_PER_DAY, { columnUnit: 'week', span: '1y' })).toBe(MS_PER_DAY);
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
