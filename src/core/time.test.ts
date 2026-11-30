import { describe, expect, it } from 'vitest';
import {
  dateInputValue,
  defaultTimeWindow,
  humanDuration,
  isValidPartitionKey,
  localDateRange,
  partitionKey,
  partitionLabel,
  shiftWindow,
  zonedDateTimeParts,
  zonedDateTimeToIso,
} from './time';

describe('time helpers', () => {
  it('partitions by UTC month', () => {
    expect(partitionKey('2026-01-31T23:00:00.000Z')).toBe('year=2026/month=01');
    expect(partitionKey('2026-02-01T00:30:00.000Z')).toBe('year=2026/month=02');
    expect(partitionLabel('year=2026/month=02')).toBe('2026-02');
    expect(isValidPartitionKey('year=2026/month=02')).toBe(true);
    expect(isValidPartitionKey('year=2026/month=2')).toBe(false);
  });

  it('creates a default window ending tomorrow', () => {
    const window = defaultTimeWindow(new Date('2026-02-10T15:00:00'), 7);
    expect(dateInputValue(window.from)).toBe('2026-02-04');
    expect(dateInputValue(window.to)).toBe('2026-02-11');
    expect(new Date(window.to).getHours()).toBe(0);
  });

  it('roundtrips date inputs as exclusive day ranges', () => {
    const range = localDateRange('2026-02-10');
    expect(range).not.toBeNull();
    if (!range) return;
    expect(dateInputValue(range.from)).toBe('2026-02-10');
    expect(Date.parse(range.to) - Date.parse(range.from)).toBe(86_400_000);
    expect(localDateRange('inte-ett-datum')).toBeNull();
  });

  it('shifts both ends of a window', () => {
    const shifted = shiftWindow(
      { from: '2026-02-01T00:00:00.000Z', to: '2026-02-08T00:00:00.000Z' },
      7,
    );
    expect(shifted.from).toBe('2026-02-08T00:00:00.000Z');
    expect(shifted.to).toBe('2026-02-15T00:00:00.000Z');
  });

  it('formats durations compactly', () => {
    expect(humanDuration(45)).toBe('45 min');
    expect(humanDuration(120)).toBe('2 h');
    expect(humanDuration(135)).toBe('2 h 15 min');
  });

  it('reads wall-clock parts in an IANA time zone', () => {
    expect(zonedDateTimeParts('2026-01-15T11:00:00.000Z', 'Europe/Stockholm')).toEqual({
      date: '2026-01-15',
      time: '12:00',
    });
    expect(zonedDateTimeParts('2026-07-15T10:00:00.000Z', 'Europe/Stockholm')).toEqual({
      date: '2026-07-15',
      time: '12:00',
    });
    expect(zonedDateTimeParts('inte-ett-datum', 'UTC')).toBeNull();
  });

  it('converts wall-clock times in an IANA time zone to UTC', () => {
    expect(zonedDateTimeToIso('2026-01-15', '12:00', 'Europe/Stockholm')).toBe(
      '2026-01-15T11:00:00.000Z',
    );
    expect(zonedDateTimeToIso('2026-07-15', '12:00', 'Europe/Stockholm')).toBe(
      '2026-07-15T10:00:00.000Z',
    );
    expect(zonedDateTimeToIso('2026-07-15', '12:00', 'UTC')).toBe(
      '2026-07-15T12:00:00.000Z',
    );
    expect(zonedDateTimeToIso('2026-02-30', '12:00', 'UTC')).toBeNull();
    expect(zonedDateTimeToIso('2026-01-15', '25:00', 'UTC')).toBeNull();
    expect(zonedDateTimeToIso('inte-ett-datum', '12:00', 'UTC')).toBeNull();
  });
});
