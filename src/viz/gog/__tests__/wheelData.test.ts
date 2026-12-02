import { describe, expect, it } from 'vitest';
import { Atom, GogLayer } from '../../../core/schema';
import { prepareWheelData } from '../wheelData';

const MS_PER_DAY = 86_400_000;

function atom(stream: string, date: string, values: Record<string, number>): Atom {
  return {
    id: `${stream}-${date}-${Object.keys(values).join('-')}`,
    stream,
    start: `${date}T08:00:00.000Z`,
    end: null,
    tz: 'Europe/Stockholm',
    values,
    tags: {},
    updated_at: `${date}T08:00:00.000Z`,
    deleted_at: null,
  };
}

describe('prepareWheelData', () => {
  const atoms = [
    atom('fokus', '2026-01-05', { minuter: 60 }),
    atom('fokus', '2026-01-05', { minuter: 30 }),
    atom('träning', '2026-01-05', { kalorier: 200 }),
    atom('fokus', '2026-01-06', { minuter: 10 }),
  ];
  const layers: GogLayer[] = [
    { id: 'fokus', mark: 'line', stream: 'fokus', metric: 'minuter', yTrack: 0 },
    { id: 'träning', mark: 'area', stream: 'träning', metric: 'kalorier', yTrack: 0 },
  ];

  const data = prepareWheelData(atoms, layers, MS_PER_DAY);
  const keyFor = (iso: string) => String(Math.floor(Date.parse(iso) / MS_PER_DAY));

  it('indexerar atomer per cell', () => {
    expect(data.cellAtoms.get(keyFor('2026-01-05T00:00:00.000Z'))).toHaveLength(3);
    expect(data.cellAtoms.get(keyFor('2026-01-06T00:00:00.000Z'))).toHaveLength(1);
    expect(data.cellColors.size).toBeGreaterThan(0);
  });

  it('skickar vyns färgkanal till cellfärgerna', () => {
    const colored = prepareWheelData(atoms, layers, MS_PER_DAY, {
      by: 'stream',
      colors: { fokus: '#facc15' },
    });

    // 2026-01-06 har bara fokus, så den explicita färgen syns exakt.
    expect(colored.cellColors.get(keyFor('2026-01-06T00:00:00.000Z'))?.color).toBe('#facc15');
  });

  it('summerar varje lager per cell', () => {
    const fokus = data.layerValues.get('fokus');
    const träning = data.layerValues.get('träning');

    expect(fokus?.get(keyFor('2026-01-05T00:00:00.000Z'))?.value).toBe(90);
    expect(fokus?.get(keyFor('2026-01-05T00:00:00.000Z'))?.count).toBe(2);
    expect(fokus?.get(keyFor('2026-01-06T00:00:00.000Z'))?.value).toBe(10);
    expect(träning?.get(keyFor('2026-01-05T00:00:00.000Z'))?.value).toBe(200);
  });
});

describe('prepareWheelData – aggregering', () => {
  const atoms = [
    atom('fokus', '2026-01-05', { minuter: 60 }),
    atom('fokus', '2026-01-05', { minuter: 30 }),
    atom('fokus', '2026-01-06', { minuter: 90 }),
  ];
  const key = '2026-01-05';
  const keyFor = String(Math.floor(Date.parse(`${key}T00:00:00.000Z`) / MS_PER_DAY));

  const valueFor = (aggregate: GogLayer['aggregate']) => {
    const data = prepareWheelData(
      atoms,
      [{ id: 'fokus', mark: 'line', stream: 'fokus', metric: 'minuter', yTrack: 0, aggregate }],
      MS_PER_DAY
    );
    return data.layerValues.get('fokus')?.get(keyFor)?.value;
  };

  it('räknar mean, min, max och count per cell', () => {
    expect(valueFor('sum')).toBe(90);
    expect(valueFor('mean')).toBe(45);
    expect(valueFor('min')).toBe(30);
    expect(valueFor('max')).toBe(60);
    expect(valueFor('count')).toBe(2);
  });

  it('behåller varje post för sig när aggregate är none', () => {
    const data = prepareWheelData(
      atoms,
      [
        {
          id: 'fokus',
          mark: 'point',
          stream: 'fokus',
          metric: 'minuter',
          yTrack: 0,
          aggregate: 'none',
        },
      ],
      MS_PER_DAY
    );

    const points = data.layerPoints.get('fokus') ?? [];
    expect(points).toHaveLength(3);
    expect(points.map((point) => point.value)).toEqual([60, 30, 90]);
    // Ingen aggregering ska ha skett.
    expect(data.layerValues.get('fokus')?.size).toBe(0);
  });
});
