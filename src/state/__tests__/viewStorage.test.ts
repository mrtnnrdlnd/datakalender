import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLoggedWarnings } from '../../core/log';
import { createViewStorage } from '../viewStorage';

/** En liten fejk av Storage som kan göras blockerad eller full. */
class FakeStorage {
  readonly data = new Map<string, string>();
  failWrites = false;
  failReads = false;
  writes = 0;

  getItem(key: string) {
    if (this.failReads) throw new DOMException('blockerad', 'SecurityError');
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.writes += 1;
    if (this.failWrites) throw new DOMException('full', 'QuotaExceededError');
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

let fake: FakeStorage;
let warn: ReturnType<typeof vi.spyOn>;
const asStorage = () => fake as unknown as Storage;

beforeEach(() => {
  fake = new FakeStorage();
  resetLoggedWarnings();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
});

describe('createViewStorage', () => {
  it('sparar, läser och tar bort', () => {
    const storage = createViewStorage(asStorage);

    storage.setItem('vy', '{"a":1}');
    expect(storage.getItem('vy')).toBe('{"a":1}');

    storage.removeItem('vy');
    expect(storage.getItem('vy')).toBeNull();
  });

  it('skriver inte om samma text', () => {
    const storage = createViewStorage(asStorage);

    storage.setItem('vy', 'a');
    storage.setItem('vy', 'a');
    storage.setItem('vy', 'a');

    expect(fake.writes).toBe(1);
  });

  it('skriver en ändrad text, och igen efter att den tagits bort', () => {
    const storage = createViewStorage(asStorage);

    storage.setItem('vy', 'a');
    storage.setItem('vy', 'b');
    storage.removeItem('vy');
    storage.setItem('vy', 'b');

    expect(fake.writes).toBe(3);
  });

  it('räknar det som lästs som redan sparat', () => {
    fake.data.set('vy', 'redan');
    const storage = createViewStorage(asStorage);

    storage.getItem('vy');
    storage.setItem('vy', 'redan');

    expect(fake.writes).toBe(0);
  });

  it('försöker skriva igen efter ett misslyckat försök med samma text', () => {
    const storage = createViewStorage(asStorage);
    fake.failWrites = true;
    storage.setItem('vy', 'a');

    fake.failWrites = false;
    storage.setItem('vy', 'a');

    expect(fake.data.get('vy')).toBe('a');
  });

  it('fortsätter utan att kasta när skrivning misslyckas, och varnar en gång', () => {
    const storage = createViewStorage(asStorage);
    fake.failWrites = true;

    expect(() => storage.setItem('vy', 'a')).not.toThrow();
    expect(() => storage.setItem('vy', 'b')).not.toThrow();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('spara');
  });

  it('ger null och varnar när läsning misslyckas', () => {
    const storage = createViewStorage(asStorage);
    fake.failReads = true;

    expect(storage.getItem('vy')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('gör ingenting och varnar inte när lagring saknas', () => {
    const storage = createViewStorage(() => undefined);

    expect(storage.getItem('vy')).toBeNull();
    expect(() => storage.setItem('vy', 'a')).not.toThrow();
    expect(() => storage.removeItem('vy')).not.toThrow();
    expect(warn).not.toHaveBeenCalled();
  });
});
