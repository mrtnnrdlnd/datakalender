import { describe, expect, it } from 'vitest';
import { AtomMutationInputSchema } from '../schema';
import { prepareAtomMutation } from '../atomMutation';

describe('prepareAtomMutation', () => {
  it('gör agentens datumlösa rader till giltiga atomer', () => {
    const input = AtomMutationInputSchema.parse({
      stream: 'väder-ifjol',
      start: '2026-01-01',
      values: { temp_min_c: -16.6, temp_medel_c: -11.8, temp_max_c: -8.6 },
    });
    const atom = prepareAtomMutation(input, '2026-02-01T00:00:00.000Z', 'id-1');

    expect(atom.start).toBe('2026-01-01T00:00:00.000Z');
    expect(atom.end).toBeNull();
    expect(atom.tz).toBe('Europe/Stockholm');
    expect(atom.id).toBe('id-1');
    expect(atom.updated_at).toBe('2026-02-01T00:00:00.000Z');
    expect(atom.values).toEqual({
      temp_min_c: -16.6,
      temp_medel_c: -11.8,
      temp_max_c: -8.6,
    });
  });

  it('behåller id och normaliserar slut samt mjuk radering', () => {
    const input = AtomMutationInputSchema.parse({
      id: 'old',
      stream: 'kalender',
      start: '2026-01-01T09:00:00+01:00',
      end: '2026-01-01T10:00:00+01:00',
      deleted_at: '2026-01-02',
    });
    const atom = prepareAtomMutation(input, '2026-02-01T00:00:00.000Z', 'ignored');

    expect(atom.id).toBe('old');
    expect(atom.start).toBe('2026-01-01T08:00:00.000Z');
    expect(atom.end).toBe('2026-01-01T09:00:00.000Z');
    expect(atom.deleted_at).toBe('2026-01-02T00:00:00.000Z');
  });
});
