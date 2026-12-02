/**
 * Lagringens felhantering mot en fejkad OPFS. Poängen: bara "filen finns inte" är ett förväntat
 * läge. Andra fel får inte tolkas som en tom fil (då skriver nästa append över partitionen) och inte
 * heller skickas till IndexedDB (där raderna aldrig hittas igen när OPFS väl har filer).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLoggedWarnings } from '../log';
import { createFakeOpfs, type FakeOpfs } from '../../test/opfs';
import { appendAtoms, readAllPartitions } from '../storage';
import { makeAtom } from '../../test/factories';

const memory = vi.hoisted(() => ({ store: new Map<string, unknown>() }));
vi.mock('idb-keyval', () => ({
  get: async (key: string) => structuredClone(memory.store.get(key)),
  set: async (key: string, value: unknown) => {
    memory.store.set(key, structuredClone(value));
  },
}));
vi.mock('@octokit/rest', () => ({ Octokit: class {} }));

const IDB_PARTITIONS_KEY = 'datakalender_partitions_fallback_v1';
const MAY = 'data/year=2026/month=05/atoms.jsonl';
const atom = (id: string, start = '2026-05-01T08:00:00Z') => makeAtom({ id, start });
const line = (id: string) => JSON.stringify(atom(id)) + '\n';
const idsIn = (text: string | undefined) =>
  (text ?? '')
    .split('\n')
    .filter(Boolean)
    .map((row) => (JSON.parse(row) as { id: string }).id);

const notFound = () => new DOMException('saknas', 'NotFoundError');
let opfs: FakeOpfs;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  memory.store.clear();
  resetLoggedWarnings();
  opfs = createFakeOpfs();
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => opfs.root } });
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  warn.mockRestore();
});

describe('appendAtoms mot OPFS', () => {
  it('skapar partitionen när den inte finns', async () => {
    await appendAtoms([atom('a')]);

    expect(idsIn(opfs.read(MAY))).toEqual(['a']);
  });

  it('bygger ut en befintlig partition utan att tappa de gamla raderna', async () => {
    opfs.write(MAY, line('gammal'));

    await appendAtoms([atom('ny')]);

    expect(idsIn(opfs.read(MAY))).toEqual(['gammal', 'ny']);
  });

  it('lägger till ett radslut om filen saknar ett', async () => {
    opfs.write(MAY, JSON.stringify(atom('gammal')));

    await appendAtoms([atom('ny')]);

    expect(idsIn(opfs.read(MAY))).toEqual(['gammal', 'ny']);
  });

  it('skriver inte över partitionen när läsningen av den misslyckas', async () => {
    opfs.write(MAY, line('a') + line('b'));
    opfs.failNext(
      'getFileHandle',
      new DOMException('katalogen ändrades', 'InvalidStateError'),
      (info) => !info.create
    );

    await expect(appendAtoms([atom('ny')])).rejects.toThrow('katalogen ändrades');

    expect(idsIn(opfs.read(MAY))).toEqual(['a', 'b']);
  });

  it('skickar inte en skrivning som OPFS vägrar till IndexedDB', async () => {
    opfs.failNext(
      'getFileHandle',
      new DOMException('för lite utrymme', 'QuotaExceededError'),
      (info) => info.create
    );

    await expect(appendAtoms([atom('a')])).rejects.toThrow('för lite utrymme');

    expect(memory.store.has(IDB_PARTITIONS_KEY)).toBe(false);
    expect(opfs.read(MAY)).toBeUndefined();
  });

  it('tolkar bara NotFoundError som en tom fil', async () => {
    opfs.failNext('getFileHandle', notFound(), (info) => !info.create);

    await appendAtoms([atom('a')]);

    expect(idsIn(opfs.read(MAY))).toEqual(['a']);
  });
});

describe('readAllPartitions mot OPFS', () => {
  it('läser alla jsonl-filer under data/ och struntar i andra filer', async () => {
    opfs.write(MAY, line('a'));
    opfs.write('data/year=2026/month=06/atoms.jsonl', line('b'));
    opfs.write('data/year=2026/anteckningar.txt', 'inte data');
    opfs.write('annat/atoms.jsonl', line('utanför'));

    const files = await readAllPartitions();

    expect(Object.keys(files).sort()).toEqual([MAY, 'data/year=2026/month=06/atoms.jsonl']);
  });

  it('ger en tom lista när det inte finns någon data-katalog än', async () => {
    expect(await readAllPartitions()).toEqual({});
  });

  it('kastar vid ett läsfel i stället för att ge en ofullständig lista', async () => {
    opfs.write(MAY, line('a'));
    opfs.write('data/year=2026/month=06/atoms.jsonl', line('b'));
    opfs.failNext('getFile', new DOMException('kunde inte läsas', 'NotReadableError'));

    await expect(readAllPartitions()).rejects.toThrow('kunde inte läsas');
  });
});

describe('när OPFS inte går att öppna', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: async () => {
          throw new DOMException('inte tillåtet här', 'SecurityError');
        },
      },
    });
  });

  it('sparar i IndexedDB i stället, och läser därifrån', async () => {
    await appendAtoms([atom('a')]);

    const files = await readAllPartitions();
    expect(idsIn(files[MAY])).toEqual(['a']);
  });

  it('varnar i konsolen, men bara en gång', async () => {
    await appendAtoms([atom('a')]);
    await appendAtoms([atom('b')]);
    await readAllPartitions();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('OPFS');
  });
});
