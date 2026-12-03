import { describe, expect, it } from 'vitest';
import type { AppView, CalendarSpec, GogLayer, ViewSpec } from '../../core/schema';
import { computeViewSpecUpdate, type ViewSpecState } from '../viewSpec';

const LAYER_A: GogLayer = { id: 'a', mark: 'line', stream: 'sömn', yTrack: 0 };
const LAYER_B: GogLayer = { id: 'b', mark: 'bar', stream: 'fokus', yTrack: 1 };

function view(overrides: Partial<AppView> = {}): AppView {
  return {
    id: 'v1',
    name: 'Översikt',
    streams: ['temperatur'],
    layers: [],
    calendar: { columnUnit: 'week' },
    zoom: 1,
    ...overrides,
  };
}

function state(overrides: Partial<ViewSpecState> = {}): ViewSpecState {
  return {
    centerTime: Date.UTC(2026, 0, 1),
    camera: { zoom: 1 },
    layers: [],
    calendar: { columnUnit: 'week' },
    views: [view(), view({ id: 'v2', name: 'Andra' })],
    activeViewId: 'v1',
    ...overrides,
  };
}

const update = (spec: ViewSpec, s: ViewSpecState = state()) => computeViewSpecUpdate(s, spec);
const activeView = (result: ReturnType<typeof update>) =>
  result.views.find((v) => v.id === 'v1') as AppView;

describe('computeViewSpecUpdate: fokus och zoom', () => {
  it('centrerar hjulet mitt i fokusintervallet och zoomar in till 3.4', () => {
    const result = update({
      wheel: { focusStart: '2026-03-01T00:00:00Z', focusEnd: '2026-03-03T00:00:00Z' },
    });

    expect(result.centerTime).toBe(Date.UTC(2026, 2, 2));
    expect(result.camera).toEqual({ zoom: 3.4 });
  });

  it('använder zoomen från specen tillsammans med fokus', () => {
    const result = update({ wheel: { focusStart: '2026-03-01T00:00:00Z', zoom: 5 } });

    expect(result.camera).toEqual({ zoom: 5 });
  });

  it('centrerar på starten när slutet saknas eller inte är senare', () => {
    const start = Date.UTC(2026, 2, 1);

    expect(update({ wheel: { focusStart: '2026-03-01T00:00:00Z' } }).centerTime).toBe(start);
    expect(
      update({ wheel: { focusStart: '2026-03-01T00:00:00Z', focusEnd: '2026-02-01T00:00:00Z' } })
        .centerTime
    ).toBe(start);
  });

  it('ändrar bara zoomen när bara zoom anges, och behåller tiden', () => {
    const s = state({ centerTime: 12345 });

    const result = update({ wheel: { zoom: 2.5 } }, s);

    expect(result.camera).toEqual({ zoom: 2.5 });
    expect(result.centerTime).toBe(12345);
  });

  it('ändrar inte ens zoomen när fokus inte går att tolka', () => {
    const s = state({ centerTime: 12345, camera: { zoom: 1.5 } });

    const result = update({ wheel: { focusStart: 'inte ett datum', zoom: 5 } }, s);

    expect(result.centerTime).toBe(12345);
    expect(result.camera).toEqual({ zoom: 1.5 });
  });

  it('behåller tid och zoom när varken fokus eller zoom anges, och för null', () => {
    const s = state({ centerTime: 777, camera: { zoom: 2 } });

    for (const spec of [{}, { wheel: {} }, { wheel: { zoom: null, focusStart: null } }]) {
      const result = update(spec, s);
      expect(result.centerTime).toBe(777);
      expect(result.camera).toEqual({ zoom: 2 });
    }
  });
});

describe('computeViewSpecUpdate: spår och den aktiva vyn', () => {
  it('ersätter spåren och skriver dem till den aktiva vyn, inte till andra vyer', () => {
    const result = update({ wheel: { tracks: [LAYER_A, LAYER_B] } });

    expect(result.layers).toEqual([LAYER_A, LAYER_B]);
    expect(activeView(result).layers).toEqual([LAYER_A, LAYER_B]);
    expect(result.views.find((v) => v.id === 'v2')?.layers).toEqual([]);
  });

  it('behåller spåren när tracks är null eller utelämnat', () => {
    const s = state({ layers: [LAYER_A] });

    expect(update({ wheel: { tracks: null } }, s).layers).toEqual([LAYER_A]);
    expect(update({}, s).layers).toEqual([LAYER_A]);
  });

  it('lägger spårens streams till vyns datakontext utan dubbletter', () => {
    const s = state({ views: [view({ streams: ['sömn'] })] });

    const result = update({ wheel: { tracks: [LAYER_A, LAYER_B] } }, s);

    expect(activeView(result).streams).toEqual(['sömn', 'fokus']);
  });

  it('ersätter vyns streams när streams anges (tom lista = ingen data)', () => {
    const s = state({ views: [view({ streams: ['gammal'] })] });

    expect(activeView(update({ streams: ['ny'] }, s)).streams).toEqual(['ny']);
    expect(activeView(update({ streams: [] }, s)).streams).toEqual([]);
  });

  it('behåller vyns streams när streams är null', () => {
    const s = state({ views: [view({ streams: ['gammal'] })] });

    expect(activeView(update({ streams: null }, s)).streams).toEqual(['gammal']);
  });

  it('sparar zoom och fokus på den aktiva vyn', () => {
    const result = update({
      wheel: { focusStart: '2026-03-01T00:00:00Z', focusEnd: '2026-03-03T00:00:00Z', zoom: 4 },
    });

    expect(activeView(result)).toMatchObject({
      zoom: 4,
      focusStart: '2026-03-01T00:00:00Z',
      focusEnd: '2026-03-03T00:00:00Z',
    });
  });

  it('behåller vyns sparade fokus när inget nytt fokus anges', () => {
    const s = state({ views: [view({ focusStart: '2026-01-01T00:00:00Z' })] });

    expect(activeView(update({ wheel: { zoom: 2 } }, s)).focusStart).toBe('2026-01-01T00:00:00Z');
  });

  it('ändrar ingen vy när den aktiva vyn inte finns', () => {
    const s = state({ activeViewId: 'saknas' });

    const result = update({ wheel: { tracks: [LAYER_A] } }, s);

    expect(result.views).toEqual(s.views);
  });
});

describe('computeViewSpecUpdate: kalenderpatch', () => {
  const baseCalendar: CalendarSpec = {
    columnUnit: 'week',
    span: '1y',
    unrollStart: 1.2,
    color: 'stream',
  };
  const s = state({ calendar: baseCalendar });

  it('ändrar bara fälten som anges och behåller resten, även färgen', () => {
    const result = update({ wheel: { calendar: { columnUnit: 'day', span: '3mo' } } }, s);

    expect(result.calendar).toEqual({
      columnUnit: 'day',
      span: '3mo',
      unrollStart: 1.2,
      color: 'stream',
    });
  });

  it('skriver igenom kalendern till den aktiva vyn', () => {
    const result = update({ wheel: { calendar: { unrollEnd: 3 } } }, s);

    expect(activeView(result).calendar).toEqual(result.calendar);
    expect(result.calendar.unrollEnd).toBe(3);
  });

  it('tillämpar varje fält i patchen', () => {
    const keyframes = [{ zoom: 1, angle: 90 }];

    const result = update(
      {
        wheel: {
          calendar: {
            columnUnit: 'hour',
            span: '1d',
            unrollStart: 1.4,
            unrollEnd: 3,
            breakAngle: 90,
            breakAngleByZoom: keyframes,
            cameraAngleByZoom: keyframes,
            color: '#facc15',
          },
        },
      },
      state()
    );

    expect(result.calendar).toEqual({
      columnUnit: 'hour',
      span: '1d',
      unrollStart: 1.4,
      unrollEnd: 3,
      breakAngle: 90,
      breakAngleByZoom: keyframes,
      cameraAngleByZoom: keyframes,
      color: '#facc15',
    });
  });

  it('color: null rensar färgen, utelämnad färg behåller den', () => {
    expect(update({ wheel: { calendar: { color: null } } }, s).calendar.color).toBeUndefined();
    expect(update({ wheel: { calendar: { span: '1w' } } }, s).calendar.color).toBe('stream');
  });

  it('ersätter en lista med en tom lista (återställer)', () => {
    const withKeyframes = state({
      calendar: { columnUnit: 'week', cameraAngleByZoom: [{ zoom: 1, angle: 90 }] },
    });

    const result = update({ wheel: { calendar: { cameraAngleByZoom: [] } } }, withKeyframes);

    expect(result.calendar.cameraAngleByZoom).toEqual([]);
  });

  it('tillämpar kalenderkolumn per zoom och skriver den till vyn', () => {
    const keyframes = [
      { zoom: 1, unit: 'week' as const },
      { zoom: 2.4, unit: 'day' as const },
    ];

    const result = update({ wheel: { calendar: { columnUnitByZoom: keyframes } } });

    expect(result.calendar.columnUnitByZoom).toEqual(keyframes);
    expect(activeView(result).calendar.columnUnitByZoom).toEqual(keyframes);
  });

  it('tillämpar kontinuerliga kolumnlängder per zoom', () => {
    const keyframes = [
      { zoom: 1, span: '7d' },
      { zoom: 2.4, span: '1d' },
      { zoom: 3.5, span: '45m' },
    ];

    const result = update({
      wheel: { calendar: { columnSpan: '7d', columnSpanByZoom: keyframes } },
    });

    expect(result.calendar.columnSpan).toBe('7d');
    expect(result.calendar.columnSpanByZoom).toEqual(keyframes);
    expect(activeView(result).calendar.columnSpanByZoom).toEqual(keyframes);
  });

  it('lämnar kalendern orörd när patchen saknas eller är null', () => {
    expect(update({}, s).calendar).toBe(baseCalendar);
    expect(update({ wheel: { calendar: null } }, s).calendar).toBe(baseCalendar);
  });

  it('ändrar inte det ursprungliga tillståndet', () => {
    const before = structuredClone(s);

    update({ wheel: { tracks: [LAYER_A], calendar: { columnUnit: 'day' }, zoom: 3 } }, s);

    expect(s).toEqual(before);
  });
});
