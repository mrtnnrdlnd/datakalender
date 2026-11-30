import { describe, expect, it } from 'vitest';
import { ViewSpecSchema } from '../schema';

describe('ViewSpec', () => {
  it('beskriver årshjulets spår, kalender och datakontext', () => {
    const parsed = ViewSpecSchema.parse({
      wheel: {
        calendar: { columnUnit: 'hour' },
        tracks: [{ id: 't1', mark: 'area', stream: 'fokus', color: '#ef4444' }],
        zoom: 2,
      },
      streams: ['fokus'],
    });

    expect(parsed.wheel?.tracks?.[0].stream).toBe('fokus');
    expect(parsed.wheel?.calendar?.columnUnit).toBe('hour');
    expect(parsed.wheel?.zoom).toBe(2);
    expect(parsed.streams).toEqual(['fokus']);
  });

  it('tar inte emot graf-specar för chatten', () => {
    const parsed = ViewSpecSchema.parse({
      plot: { marks: [{ type: 'dot' }] },
      wheel: { zoom: 1 },
    });

    expect('plot' in parsed).toBe(false);
  });
});
