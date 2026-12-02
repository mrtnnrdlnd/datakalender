import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Atom } from '../schema';
import {
  appendAtoms,
  mergeJsonl,
  partitionPathFor,
  readAllPartitions,
  saveConfig,
  syncWithGithub,
} from '../storage';

// IndexedDB finns inte i Node. Minnesversionen väntar en tick i varje anrop och klonar
// värden som IndexedDB gör, så att överlappande läs-ändra-skriv-sekvenser kan avslöjas.
const memory = vi.hoisted(() => ({ store: new Map<string, unknown>() }));
vi.mock('idb-keyval', () => {
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));
  return {
    get: async (key: string) => {
      await tick();
      return structuredClone(memory.store.get(key));
    },
    set: async (key: string, value: unknown) => {
      await tick();
      memory.store.set(key, structuredClone(value));
    },
  };
});

// GitHub-API:t: getContent kan hållas kvar, så att ett test kan skriva lokalt medan synken väntar.
const github = vi.hoisted(() => ({
  remoteText: '',
  gate: Promise.resolve(),
  getContentCalls: 0,
}));
vi.mock('@octokit/rest', () => ({
  Octokit: class {
    repos = {
      getContent: async () => {
        github.getContentCalls += 1;
        await github.gate;
        return {
          data: {
            type: 'file',
            sha: 'remote-sha',
            content: Buffer.from(github.remoteText, 'utf8').toString('base64'),
          },
        };
      },
      createOrUpdateFileContents: async () => ({ data: { content: { sha: 'new-sha' } } }),
    };
  },
}));

function atom(id: string, start: string, updatedAt = start, note = id): Atom {
  return {
    id,
    stream: 'test',
    start,
    end: null,
    tz: 'Europe/Stockholm',
    values: { v: 1 },
    tags: {},
    note,
    updated_at: updatedAt,
    deleted_at: null,
  };
}

const jsonl = (...atoms: Atom[]) => atoms.map((a) => JSON.stringify(a)).join('\n') + '\n';
const parseJsonl = (text: string) =>
  text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Atom);

const MAY = 'data/year=2026/month=05/atoms.jsonl';
const JUNE = 'data/year=2026/month=06/atoms.jsonl';

/**
 * Web Locks beter sig som en exklusiv kö per namn. Node 24 har egna, Node 20 (som CI kör) saknar
 * dem, så testerna körs i båda lägena i stället för att bero på vilken Node som kör.
 */
function installFakeWebLocks() {
  const tails = new Map<string, Promise<unknown>>();
  const request = (name: string, callback: () => Promise<unknown>) => {
    const run = (tails.get(name) ?? Promise.resolve()).then(callback);
    tails.set(
      name,
      run.then(
        () => undefined,
        () => undefined
      )
    );
    return run;
  };
  vi.stubGlobal('navigator', { locks: { request } });
}

const lockModes: [string, () => void][] = [
  ['med Web Locks', installFakeWebLocks],
  ['utan Web Locks', () => vi.stubGlobal('navigator', {})],
];

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  memory.store.clear();
  github.remoteText = '';
  github.gate = Promise.resolve();
  github.getContentCalls = 0;
});

describe('partitionPathFor', () => {
  it('lägger posten i månadens partition enligt UTC', () => {
    expect(partitionPathFor('2026-05-01T08:00:00Z')).toBe(MAY);
    // 2026-05-31T22:30Z: lokal tid är redan 1 juni, men partitionen följer UTC.
    expect(partitionPathFor('2026-06-01T00:30:00+02:00')).toBe(MAY);
  });

  it('faller tillbaka på 1970-01 för ett ogiltigt datum', () => {
    expect(partitionPathFor('inte ett datum')).toBe('data/year=1970/month=01/atoms.jsonl');
  });
});

describe('mergeJsonl', () => {
  it('låter den senaste updated_at vinna per id och behåller poster från båda sidor', () => {
    const local = jsonl(
      atom('a', '2026-05-01T08:00:00Z', '2026-05-02T10:00:00Z', 'a lokal (ny)'),
      atom('b', '2026-05-02T08:00:00Z')
    );
    const remote = jsonl(
      atom('a', '2026-05-01T08:00:00Z', '2026-05-02T09:00:00Z', 'a fjärr (gammal)'),
      atom('c', '2026-05-03T08:00:00Z')
    );

    const merged = parseJsonl(mergeJsonl(local, remote));

    expect(merged.map((a) => a.id)).toEqual(['a', 'b', 'c']);
    expect(merged[0].note).toBe('a lokal (ny)');
  });

  it('jämför updated_at som tidpunkter, inte som text (tidszonsoffset)', () => {
    // 10:00+01:00 är 09:00Z, alltså äldre än fjärrens 09:30Z, men större som text.
    const local = jsonl(atom('a', '2026-05-01T08:00:00Z', '2026-05-02T10:00:00+01:00', 'lokal'));
    const remote = jsonl(atom('a', '2026-05-01T08:00:00Z', '2026-05-02T09:30:00Z', 'fjärr'));

    expect(parseJsonl(mergeJsonl(local, remote))[0].note).toBe('fjärr');
  });

  it('jämför updated_at korrekt med och utan bråkdelssekunder', () => {
    // ...:00.500Z är senare än ...:00Z, men "." sorterar före "Z" som text.
    const local = jsonl(atom('a', '2026-05-01T08:00:00Z', '2026-05-02T10:00:00.500Z', 'lokal'));
    const remote = jsonl(atom('a', '2026-05-01T08:00:00Z', '2026-05-02T10:00:00Z', 'fjärr'));

    expect(parseJsonl(mergeJsonl(local, remote))[0].note).toBe('lokal');
  });

  it('låter den lokala raden vinna när tidsstämplarna är lika', () => {
    const stamp = '2026-05-02T10:00:00Z';
    const local = jsonl(atom('a', '2026-05-01T08:00:00Z', stamp, 'lokal'));
    const remote = jsonl(atom('a', '2026-05-01T08:00:00Z', stamp, 'fjärr'));

    expect(parseJsonl(mergeJsonl(local, remote))[0].note).toBe('lokal');
  });

  it('hoppar över tomma och ogiltiga rader och sorterar på start', () => {
    const local = `inte json\n\n{"id":"saknar-fält"}\n${jsonl(atom('sen', '2026-05-09T08:00:00Z'))}`;
    const remote = jsonl(atom('tidig', '2026-05-01T08:00:00Z'));

    const merged = mergeJsonl(local, remote);

    expect(parseJsonl(merged).map((a) => a.id)).toEqual(['tidig', 'sen']);
    expect(merged.endsWith('\n')).toBe(true);
  });
});

describe.each(lockModes)('appendAtoms (%s)', (_label, installLocks) => {
  beforeEach(() => {
    installLocks();
  });

  it('lägger till rader i månadens partition', async () => {
    await appendAtoms([atom('a', '2026-05-01T08:00:00Z')]);
    await appendAtoms([atom('b', '2026-05-02T08:00:00Z')]);

    const files = await readAllPartitions();
    expect(Object.keys(files)).toEqual([MAY]);
    expect(parseJsonl(files[MAY]).map((a) => a.id)).toEqual(['a', 'b']);
  });

  it('tappar inga rader när flera skrivningar till samma partition överlappar', async () => {
    await Promise.all([
      appendAtoms([atom('a', '2026-05-01T08:00:00Z')]),
      appendAtoms([atom('b', '2026-05-02T08:00:00Z')]),
      appendAtoms([atom('c', '2026-05-03T08:00:00Z')]),
    ]);

    const files = await readAllPartitions();
    expect(
      parseJsonl(files[MAY])
        .map((a) => a.id)
        .sort()
    ).toEqual(['a', 'b', 'c']);
  });

  it('tappar ingen partition när skrivningar till olika månader överlappar', async () => {
    await Promise.all([
      appendAtoms([atom('maj', '2026-05-01T08:00:00Z')]),
      appendAtoms([atom('juni', '2026-06-01T08:00:00Z')]),
    ]);

    const files = await readAllPartitions();
    expect(Object.keys(files).sort()).toEqual([MAY, JUNE]);
  });

  it('returnerar partitionerna som skrevs, och gör ingenting för en tom lista', async () => {
    expect(await appendAtoms([])).toEqual([]);
    expect(await appendAtoms([atom('a', '2026-05-01T08:00:00Z')])).toEqual([MAY]);
  });
});

describe.each(lockModes)('syncWithGithub (%s)', (_label, installLocks) => {
  beforeEach(() => {
    installLocks();
  });

  it('tappar inte rader som skrevs lokalt medan synken väntade på nätverket', async () => {
    await saveConfig({
      provider: 'openai',
      apiKey: 'x',
      model: 'm',
      githubToken: 'token',
      githubOwner: 'owner',
      githubRepo: 'repo',
    });
    await appendAtoms([atom('lokal', '2026-05-01T08:00:00Z')]);
    github.remoteText = jsonl(atom('fjärr', '2026-05-02T08:00:00Z'));

    let release!: () => void;
    github.gate = new Promise<void>((resolve) => (release = resolve));
    const sync = syncWithGithub();

    // Synken har läst den lokala filen och väntar nu på GitHub.
    await vi.waitFor(() => expect(github.getContentCalls).toBe(1));
    await appendAtoms([atom('ny', '2026-05-03T08:00:00Z')]);
    release();
    await sync;

    const files = await readAllPartitions();
    expect(
      parseJsonl(files[MAY])
        .map((a) => a.id)
        .sort()
    ).toEqual(['fjärr', 'lokal', 'ny']);
  });
});
