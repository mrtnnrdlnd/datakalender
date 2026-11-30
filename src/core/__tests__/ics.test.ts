import { describe, expect, it } from 'vitest';
import { DataConnectionSchema } from '../schema';
import { mapIcsEventsToAtoms, parseIcsEvents } from '../ics';

const NOW = Date.UTC(2026, 10, 30, 12);

const ics = (...lines: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...lines, 'END:VCALENDAR'].join('\r\n');

describe('ICS-tolkning', () => {
  it('läser ett enkelt VEVENT med UTC-tider', () => {
    const events = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:event-1',
        'DTSTART:20261130T100000Z',
        'DTEND:20261130T113000Z',
        'SUMMARY:Möte',
        'LOCATION:Rum 1',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      uid: 'event-1',
      summary: 'Möte',
      location: 'Rum 1',
      start: '2026-11-30T10:00:00.000Z',
      end: '2026-11-30T11:30:00.000Z',
      allDay: false,
    });
  });

  it('räknar om TZID-tider till rätt UTC, även över sommartid', () => {
    const winter = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:vinter',
        'DTSTART;TZID=Europe/Stockholm:20261130T100000',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );
    expect(winter[0].start).toBe('2026-11-30T09:00:00.000Z');

    const summer = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:sommar',
        'DTSTART;TZID=Europe/Stockholm:20260715T100000',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );
    expect(summer[0].start).toBe('2026-07-15T08:00:00.000Z');
  });

  it('behandlar heldagshändelser som lokal midnatt till nästa midnatt', () => {
    const events = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:julafton',
        'DTSTART;VALUE=DATE:20261224',
        'DTEND;VALUE=DATE:20261225',
        'SUMMARY:Julafton',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );

    expect(events[0]).toMatchObject({
      allDay: true,
      start: '2026-12-23T23:00:00.000Z',
      end: '2026-12-24T23:00:00.000Z',
    });
  });

  it('viker upp brutna rader och tolkar escapade tecken', () => {
    const events = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:lang',
        'DTSTART:20261130T100000Z',
        'SUMMARY:Lång titel som',
        '  fortsätter\\, med komma\\nOch ny rad',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );

    expect(events[0].summary).toBe('Lång titel som fortsätter, med komma\nOch ny rad');
  });

  it('använder DURATION när DTEND saknas', () => {
    const events = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:duration',
        'DTSTART:20261130T100000Z',
        'DURATION:PT1H30M',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );

    expect(events[0].end).toBe('2026-11-30T11:30:00.000Z');
  });

  it('hoppar över avbokade händelser', () => {
    const events = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:avbokad',
        'DTSTART:20261130T100000Z',
        'STATUS:CANCELLED',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );

    expect(events).toHaveLength(0);
  });
});

describe('ICS-upprepning', () => {
  it('expanderar WEEKLY med BYDAY och COUNT', () => {
    const events = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:veckomote',
        'DTSTART:20261130T090000Z',
        'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=3',
        'SUMMARY:Veckomöte',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );

    expect(events.map((e) => e.start)).toEqual([
      '2026-11-30T09:00:00.000Z',
      '2026-12-02T09:00:00.000Z',
      '2026-12-07T09:00:00.000Z',
    ]);
  });

  it('respekterar INTERVAL, UNTIL och EXDATE', () => {
    const events = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:varannan',
        'DTSTART:20261130T090000Z',
        'RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261204T090000Z',
        'EXDATE:20261202T090000Z',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );

    expect(events.map((e) => e.start)).toEqual([
      '2026-11-30T09:00:00.000Z',
      '2026-12-04T09:00:00.000Z',
    ]);
  });

  it('behåller lokal klockslag över sommartidsskifte', () => {
    const events = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:sommartid',
        'DTSTART;TZID=Europe/Stockholm:20260323T090000',
        'RRULE:FREQ=WEEKLY;COUNT=3',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: Date.UTC(2026, 2, 1) }
    );

    // 23 mars är CET (+1), 30 mars och 6 april är CEST (+2) efter skiftet 29 mars.
    expect(events.map((e) => e.start)).toEqual([
      '2026-03-23T08:00:00.000Z',
      '2026-03-30T07:00:00.000Z',
      '2026-04-06T07:00:00.000Z',
    ]);
  });

  it('faller tillbaka på en enda förekomst vid okänd FREQ', () => {
    const events = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:timvis',
        'DTSTART:20261130T090000Z',
        'RRULE:FREQ=HOURLY;COUNT=5',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );

    expect(events).toHaveLength(1);
  });
});

describe('ICS till Atom-rader', () => {
  it('skriver händelser som poster med stabila id', () => {
    const connection = DataConnectionSchema.parse({
      id: 'arbetskalender',
      name: 'Arbetskalender',
      kind: 'ics',
      url: 'https://example.com/arbete.ics',
      stream: 'kalender:arbete',
      intervalMinutes: 360,
      tags: { team: 'plattform' },
    });

    const events = parseIcsEvents(
      ics(
        'BEGIN:VEVENT',
        'UID:event-1',
        'DTSTART:20261130T100000Z',
        'DTEND:20261130T110000Z',
        'SUMMARY:Möte',
        'LOCATION:Rum 1',
        'END:VEVENT'
      ),
      { tz: 'Europe/Stockholm', now: NOW }
    );

    const atoms = mapIcsEventsToAtoms(connection, events, '2026-11-30T12:00:00Z');
    expect(atoms).toHaveLength(1);
    expect(atoms[0]).toMatchObject({
      id: 'arbetskalender:event-1:2026-11-30T10:00:00.000Z',
      stream: 'kalender:arbete',
      start: '2026-11-30T10:00:00.000Z',
      end: '2026-11-30T11:00:00.000Z',
      tz: 'Europe/Stockholm',
      values: {},
      note: 'Möte',
      tags: {
        team: 'plattform',
        source: 'arbetskalender',
        uid: 'event-1',
        location: 'Rum 1',
      },
    });

    const again = mapIcsEventsToAtoms(connection, events, '2026-12-01T12:00:00Z');
    expect(again.map((a) => a.id)).toEqual(atoms.map((a) => a.id));
  });
});
