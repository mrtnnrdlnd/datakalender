import { describe, expect, it } from 'vitest';
import {
  buildWeatherEvents,
  weatherCodeLabel,
  weatherEventId,
  type WeatherDay,
  type WeatherLocation,
} from './weather';

const LOCATION: WeatherLocation = {
  name: 'Stockholm',
  latitude: 59.3293,
  longitude: 18.0686,
  country: 'Sverige',
  timezone: 'Europe/Stockholm',
};

const DAYS: WeatherDay[] = [
  {
    date: '2026-01-15',
    code: 3,
    tempMax: 2.4,
    tempMin: -3.1,
    precipitation: 1.2,
    windMax: 7.5,
  },
  {
    date: '2026-01-16',
    code: 71,
    tempMax: -1,
    tempMin: -6,
    precipitation: 2,
    windMax: 4,
  },
];

describe('buildWeatherEvents', () => {
  const now = new Date('2026-01-10T08:00:00Z');
  const events = buildWeatherEvents(LOCATION, DAYS, 'Europe/Stockholm', now);

  it('creates one event per day with weather metrics', () => {
    expect(events).toHaveLength(2);
    const first = events[0];
    expect(first).toBeDefined();
    if (!first) return;
    expect(first.title).toBe('Väder · Stockholm');
    expect(first.category).toBe('Väder');
    expect(first.start).toBe('2026-01-15T11:00:00.000Z');
    expect(first.end).toBe('2026-01-15T12:00:00.000Z');
    expect(first.timezone).toBe('Europe/Stockholm');
    expect(first.metrics.weather_temp_max).toBe(2.4);
    expect(first.metrics.weather_temp_min).toBe(-3.1);
    expect(first.metrics.weather_precipitation).toBe(1.2);
    expect(first.metrics.weather_wind_max).toBe(7.5);
    expect(first.metrics.weather_code).toBe(3);
    expect(first.tags).toContain('väder');
    expect(first.tags).toContain('open-meteo');
    expect(first.description).toContain('Mulet');
  });

  it('uses deterministic ids for idempotent imports', () => {
    const again = buildWeatherEvents(LOCATION, DAYS, 'Europe/Stockholm', new Date());
    expect(again.map((event) => event.id)).toEqual(events.map((event) => event.id));
    expect(new Set(events.map((event) => event.id)).size).toBe(events.length);
    expect(events[0]?.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(weatherEventId(LOCATION, '2026-01-15')).toBe(events[0]?.id);
  });

  it('skips days without any weather value', () => {
    const empty: WeatherDay = {
      date: '2026-01-17',
      code: null,
      tempMax: null,
      tempMin: null,
      precipitation: null,
      windMax: null,
    };
    expect(buildWeatherEvents(LOCATION, [empty], 'UTC')).toEqual([]);
  });

  it('localizes weather codes', () => {
    expect(weatherCodeLabel(0)).toBe('Klart');
    expect(weatherCodeLabel(95)).toBe('Åska');
    expect(weatherCodeLabel(null)).toBe('Väder');
    expect(weatherCodeLabel(1234)).toBe('Väderkod 1234');
  });
});
