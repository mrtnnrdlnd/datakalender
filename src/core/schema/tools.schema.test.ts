import { describe, expect, it } from 'vitest';
import {
  CreateEventsInputSchema,
  DeleteEventsInputSchema,
  QueryEventsInputSchema,
  StagedMutationOutputSchema,
  UpdateEventsInputSchema,
} from './tools.schema';

const event = {
  title: 'Fokuspass',
  start: '2026-02-03T09:00:00Z',
  end: '2026-02-03T10:00:00Z',
  category: 'Fokus',
  metrics: { focus: 8 },
  tags: ['djuparbete'],
};

describe('LLM tool schemas', () => {
  it('defaults mutations to dry_run=true', () => {
    const parsed = CreateEventsInputSchema.parse({ events: [event] });
    expect(parsed.dry_run).toBe(true);
  });

  it('accepts dry_run=false in the schema but tools refuse it', () => {
    const parsed = CreateEventsInputSchema.parse({ events: [event], dry_run: false });
    expect(parsed.dry_run).toBe(false);
  });

  it('rejects unsafe metric keys in event drafts', () => {
    const result = CreateEventsInputSchema.safeParse({
      events: [{ ...event, metrics: { 'fel nyckel': 1 } }],
    });
    expect(result.success).toBe(false);
  });

  it('validates update and delete payloads', () => {
    expect(
      UpdateEventsInputSchema.parse({
        updates: [{ id: 'abc', title: 'Nytt', metrics: { focus: 9 } }],
      }).dry_run,
    ).toBe(true);
    expect(DeleteEventsInputSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(DeleteEventsInputSchema.safeParse({ ids: ['a'] }).success).toBe(true);
  });

  it('defaults query limits and accepts open ranges', () => {
    const parsed = QueryEventsInputSchema.parse({});
    expect(parsed.limit).toBe(100);
    expect(parsed.from).toBeUndefined();
    expect(QueryEventsInputSchema.safeParse({ from: 'inte-ett-datum' }).success).toBe(false);
  });

  it('validates staged mutation output', () => {
    const parsed = StagedMutationOutputSchema.parse({
      status: 'awaiting_confirmation',
      confirmation_token: 'token',
      summary: 'Skapa 1 händelse',
      details: ['Fokuspass'],
      notes: [],
      affected: 1,
      dry_run: true,
      message: 'Bekräfta i chatten',
    });
    expect(parsed.status).toBe('awaiting_confirmation');
  });
});
