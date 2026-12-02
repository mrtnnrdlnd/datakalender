import type { Atom } from '../core/schema';

const DEFAULT_START = '2026-01-01T08:00:00.000Z';

/**
 * En giltig post för tester. `updated_at` följer `start` om den inte anges, så att en post som
 * flyttas i tiden också räknas som uppdaterad då.
 */
export function makeAtom(overrides: Partial<Atom> = {}): Atom {
  const start = overrides.start ?? DEFAULT_START;
  return {
    id: 'atom',
    stream: 'test',
    start,
    end: null,
    tz: 'Europe/Stockholm',
    values: {},
    tags: {},
    updated_at: start,
    deleted_at: null,
    ...overrides,
  };
}
