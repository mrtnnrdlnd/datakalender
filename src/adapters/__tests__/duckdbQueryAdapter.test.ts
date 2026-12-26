import { describe, expect, it, vi } from 'vitest';
import type { PartitionStoragePort } from '../../ports';
import {
  createDuckDbQueryAdapter,
  flatPartitionName,
  type DuckDbHandle,
} from '../duckdbQueryAdapter';

function createFakeDuckDb() {
  const dropFile = vi.fn(async () => {});
  const registerFileText = vi.fn(async () => {});
  const query = vi.fn(async () => ({ toArray: () => [] }));

  const handle: DuckDbHandle = {
    db: { dropFile, registerFileText },
    conn: { query },
  };
  return { handle, dropFile, registerFileText, query };
}

function createMemoryStorage(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial));
  const readAllPartitions = vi.fn(async () => Object.fromEntries(files.entries()));
  const readPartition = vi.fn(async (path: string) => files.get(path) ?? '');
  const storage: PartitionStoragePort = {
    appendAtoms: vi.fn(async () => []),
    readAllPartitions,
    readPartition,
    writeMergedPartition: vi.fn(async (path, content) => {
      files.set(path, content);
    }),
  };
  return { files, storage, readAllPartitions, readPartition };
}

describe('duckdbQueryAdapter (inkrementell partitionsuppdatering)', () => {
  const janPath = 'data/year=2026/month=01/atoms.jsonl';
  const febPath = 'data/year=2026/month=02/atoms.jsonl';

  it('byter enbart ut den ändrade månaden vid syncPartitions(changedPaths)', async () => {
    const fakeDb = createFakeDuckDb();
    const { files, storage, readAllPartitions, readPartition } = createMemoryStorage({
      [janPath]: '{"id":"a1"}\n',
      [febPath]: '{"id":"b1"}\n',
    });

    const engine = createDuckDbQueryAdapter({
      storage,
      startDb: async () => fakeDb.handle,
    });

    // Första init laddar båda partitionerna.
    await engine.init();
    expect(readAllPartitions).toHaveBeenCalledTimes(1);
    expect(fakeDb.registerFileText).toHaveBeenCalledTimes(2);
    expect(fakeDb.dropFile).not.toHaveBeenCalled();

    fakeDb.registerFileText.mockClear();
    fakeDb.dropFile.mockClear();
    fakeDb.query.mockClear();
    readAllPartitions.mockClear();

    // Uppdatera endast februari och synka inkrementellt.
    files.set(febPath, '{"id":"b1"}\n{"id":"b2"}\n');
    const changed = await engine.syncPartitions([febPath]);

    expect(changed).toBe(true);
    expect(readAllPartitions).not.toHaveBeenCalled();
    expect(readPartition).toHaveBeenCalledTimes(1);
    expect(readPartition).toHaveBeenCalledWith(febPath);
    expect(fakeDb.dropFile).toHaveBeenCalledTimes(1);
    expect(fakeDb.dropFile).toHaveBeenCalledWith(flatPartitionName(febPath));
    expect(fakeDb.registerFileText).toHaveBeenCalledTimes(1);
    expect(fakeDb.registerFileText).toHaveBeenCalledWith(
      flatPartitionName(febPath),
      '{"id":"b1"}\n{"id":"b2"}\n'
    );
    // Vyerna byggs om efter den ändrade filen.
    expect(fakeDb.query.mock.calls.length).toBeGreaterThan(0);
  });

  it('hoppar över vy-ombyggnad när innehållet har identiskt fingeravtryck', async () => {
    const fakeDb = createFakeDuckDb();
    const { storage } = createMemoryStorage({
      [janPath]: '{"id":"a1"}\n',
    });

    const engine = createDuckDbQueryAdapter({
      storage,
      startDb: async () => fakeDb.handle,
    });

    await engine.init();
    fakeDb.registerFileText.mockClear();
    fakeDb.dropFile.mockClear();
    fakeDb.query.mockClear();

    const changed = await engine.syncPartitions([janPath]);
    expect(changed).toBe(false);
    expect(fakeDb.dropFile).not.toHaveBeenCalled();
    expect(fakeDb.registerFileText).not.toHaveBeenCalled();
    expect(fakeDb.query).not.toHaveBeenCalled();
  });

  it('släpper en partition när dess innehåll tömts', async () => {
    const fakeDb = createFakeDuckDb();
    const { files, storage } = createMemoryStorage({
      [janPath]: '{"id":"a1"}\n',
      [febPath]: '{"id":"b1"}\n',
    });

    const engine = createDuckDbQueryAdapter({
      storage,
      startDb: async () => fakeDb.handle,
    });

    await engine.init();
    fakeDb.dropFile.mockClear();
    fakeDb.registerFileText.mockClear();

    files.delete(febPath);
    const changed = await engine.syncPartitions([febPath]);

    expect(changed).toBe(true);
    expect(fakeDb.dropFile).toHaveBeenCalledWith(flatPartitionName(febPath));
    expect(fakeDb.registerFileText).not.toHaveBeenCalled();
  });
});
