import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTaskQueue, withLock } from '../lock';

const tick = (ms = 2) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** En uppgift som loggar start och slut, så att överlapp syns i loggen. */
function logged(log: string[], name: string, ms = 5, fail = false) {
  return async () => {
    log.push(`start:${name}`);
    await tick(ms);
    log.push(`end:${name}`);
    if (fail) throw new Error(`${name} misslyckades`);
    return name;
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createTaskQueue', () => {
  it('kör uppgifter en i taget i den ordning de köades', async () => {
    const queue = createTaskQueue();
    const log: string[] = [];

    const results = await Promise.all([
      queue.run(logged(log, 'a', 10)),
      queue.run(logged(log, 'b', 1)),
      queue.run(logged(log, 'c', 5)),
    ]);

    expect(results).toEqual(['a', 'b', 'c']);
    expect(log).toEqual(['start:a', 'end:a', 'start:b', 'end:b', 'start:c', 'end:c']);
  });

  it('går vidare efter en misslyckad uppgift och ger felet bara till den uppgiften', async () => {
    const queue = createTaskQueue();
    const log: string[] = [];

    const failing = queue.run(logged(log, 'a', 1, true));
    const next = queue.run(logged(log, 'b', 1));

    await expect(failing).rejects.toThrow('a misslyckades');
    await expect(next).resolves.toBe('b');
  });

  it('idle() löses när allt köat är klart, även efter ett fel', async () => {
    const queue = createTaskQueue();
    const log: string[] = [];

    void queue.run(logged(log, 'a', 5, true)).catch(() => undefined);
    void queue.run(logged(log, 'b', 5));
    await queue.idle();

    expect(log).toEqual(['start:a', 'end:a', 'start:b', 'end:b']);
  });

  it('idle() löses direkt när inget är köat', async () => {
    await expect(createTaskQueue().idle()).resolves.toBeUndefined();
  });
});

describe('withLock utan Web Locks', () => {
  it('köar anrop med samma namn i den här JS-kontexten', async () => {
    vi.stubGlobal('navigator', {});
    const log: string[] = [];

    await Promise.all([
      withLock('namn', logged(log, 'a', 10)),
      withLock('namn', logged(log, 'b', 1)),
    ]);

    expect(log).toEqual(['start:a', 'end:a', 'start:b', 'end:b']);
  });

  it('låter olika namn köra samtidigt', async () => {
    vi.stubGlobal('navigator', {});
    const log: string[] = [];

    await Promise.all([
      withLock('ett', logged(log, 'a', 10)),
      withLock('två', logged(log, 'b', 10)),
    ]);

    expect(log.slice(0, 2).sort()).toEqual(['start:a', 'start:b']);
  });

  it('fungerar även när navigator saknas helt', async () => {
    vi.stubGlobal('navigator', undefined);

    await expect(withLock('namn', async () => 42)).resolves.toBe(42);
  });

  it('ger tillbaka uppgiftens fel utan att blockera nästa anrop', async () => {
    vi.stubGlobal('navigator', {});

    await expect(
      withLock('namn', async () => {
        throw new Error('fel');
      })
    ).rejects.toThrow('fel');
    await expect(withLock('namn', async () => 'ok')).resolves.toBe('ok');
  });
});

describe('withLock med Web Locks', () => {
  it('lämnar låset till navigator.locks och ger tillbaka uppgiftens resultat', async () => {
    const request = vi.fn(async (_name: string, callback: (lock: null) => Promise<unknown>) =>
      callback(null)
    );
    vi.stubGlobal('navigator', { locks: { request } });

    const result = await withLock('datakalender-storage', async () => 'klart');

    expect(result).toBe('klart');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe('datakalender-storage');
  });

  it('ger tillbaka uppgiftens fel', async () => {
    const request = vi.fn(async (_name: string, callback: (lock: null) => Promise<unknown>) =>
      callback(null)
    );
    vi.stubGlobal('navigator', { locks: { request } });

    await expect(
      withLock('namn', async () => {
        throw new Error('fel');
      })
    ).rejects.toThrow('fel');
  });

  it('använder inte reservkön när Web Locks finns', async () => {
    const request = vi.fn(async (_name: string, callback: (lock: null) => Promise<unknown>) =>
      callback(null)
    );
    vi.stubGlobal('navigator', { locks: { request } });
    const log: string[] = [];

    // Fejklåset släpper igenom allt direkt, så uppgifterna överlappar: det visar att
    // ordningen här ligger hos navigator.locks och inte hos vår egen kö.
    await Promise.all([
      withLock('namn', logged(log, 'a', 10)),
      withLock('namn', logged(log, 'b', 1)),
    ]);

    expect(log.slice(0, 2)).toEqual(['start:a', 'start:b']);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
