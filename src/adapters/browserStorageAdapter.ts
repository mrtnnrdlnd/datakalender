import { get, set } from 'idb-keyval';
import {
  AppConfig,
  Atom,
  DataConnection,
  DataConnectionSchema,
  mergeJsonl,
  partitionPathFor,
} from '../domain';
import type {
  ConfigStorePort,
  ConnectionStorePort,
  LockPort,
  PartitionStoragePort,
  ShaCachePort,
} from '../ports';
import { withLock } from '../core/lock';
import { logWarningOnce } from '../core/log';

const CONFIG_KEY = 'datakalender_config_v1';
const CONNECTIONS_KEY = 'datakalender_connections_v1';
const SHA_CACHE_KEY = 'datakalender_github_shas_v1';
const IDB_PARTITIONS_KEY = 'datakalender_partitions_fallback_v1';
/** Skyddar alla läs-ändra-skriv av partitionsfilerna, även mellan flikar. */
const STORAGE_LOCK = 'datakalender-storage';

/** "Filen eller katalogen finns inte": det enda OPFS-felet som är ett förväntat läge. */
function isNotFound(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError';
}

/**
 * Roten i OPFS, eller null när den inte går att använda i den här webbläsaren eller sessionen
 * (saknas, eller är avstängd, som i vissa privata fönster). Då används IndexedDB i stället.
 */
async function getOpfsRoot(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  try {
    return await navigator.storage.getDirectory();
  } catch (error) {
    logWarningOnce(
      'opfs-unavailable',
      'OPFS går inte att använda i den här sessionen. Data sparas i IndexedDB i stället.',
      error
    );
    return null;
  }
}

/**
 * Filens handtag, eller null när OPFS inte används eller filen inte finns (och `create` är falskt).
 * Andra fel kastas: de får inte tolkas som en tom fil, för då skriver nästa append över partitionen.
 */
async function getOpfsFileHandle(
  path: string,
  create: boolean
): Promise<FileSystemFileHandle | null> {
  const root = await getOpfsRoot();
  if (!root) return null;

  try {
    let dir = root;
    const parts = path.split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) return null;
    for (const part of parts) {
      dir = await dir.getDirectoryHandle(part, { create });
    }
    return await dir.getFileHandle(fileName, { create });
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

async function readIdbPartitions(): Promise<Record<string, string>> {
  return (await get<Record<string, string>>(IDB_PARTITIONS_KEY)) ?? {};
}

async function writeTextFile(path: string, content: string): Promise<void> {
  const handle = await getOpfsFileHandle(path, true);
  if (handle) {
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
    return;
  }
  const map = await readIdbPartitions();
  map[path] = content;
  await set(IDB_PARTITIONS_KEY, map);
}

async function readTextFile(path: string): Promise<string> {
  const handle = await getOpfsFileHandle(path, false);
  if (handle) {
    return await (await handle.getFile()).text();
  }
  const map = await readIdbPartitions();
  return map[path] ?? '';
}

export function createBrowserLockAdapter(): LockPort {
  return {
    withLock,
  };
}

export function createBrowserPartitionStorageAdapter(
  lock: LockPort = createBrowserLockAdapter()
): PartitionStoragePort {
  return {
    async appendAtoms(atoms: Atom[]): Promise<string[]> {
      const byPath = new Map<string, Atom[]>();
      for (const atom of atoms) {
        const path = partitionPathFor(atom.start);
        const list = byPath.get(path) ?? [];
        list.push(atom);
        byPath.set(path, list);
      }
      if (byPath.size === 0) return [];

      // Hela partitionsfilen läses, byggs ut och skrivs tillbaka under lås så överlappande
      // skrivningar (kopplingar, formulär, agent, annan flik) aldrig skriver över varandra.
      await lock.withLock(STORAGE_LOCK, async () => {
        for (const [path, batch] of byPath) {
          const existing = await readTextFile(path);
          const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
          const lines = batch.map((a) => JSON.stringify(a)).join('\n') + '\n';
          await writeTextFile(path, existing + prefix + lines);
        }
      });

      return Array.from(byPath.keys());
    },

    async readPartition(path: string): Promise<string> {
      return readTextFile(path);
    },

    async readAllPartitions(): Promise<Record<string, string>> {
      const result: Record<string, string> = {};

      const root = await getOpfsRoot();
      if (root) {
        const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
          for await (const [name, handle] of dir.entries()) {
            const currentPath = prefix ? `${prefix}/${name}` : name;
            if (handle.kind === 'directory') {
              await walk(handle as FileSystemDirectoryHandle, currentPath);
            } else if (name.endsWith('.jsonl')) {
              result[currentPath] = await (
                await (handle as FileSystemFileHandle).getFile()
              ).text();
            }
          }
        };
        try {
          await walk(await root.getDirectoryHandle('data', { create: false }), 'data');
        } catch (error) {
          if (!isNotFound(error)) throw error;
        }
      }

      if (Object.keys(result).length === 0) {
        const idbMap = await readIdbPartitions();
        Object.assign(result, idbMap);
      }

      return result;
    },

    async writeMergedPartition(path: string, merged: string): Promise<void> {
      await lock.withLock(STORAGE_LOCK, async () => {
        const current = await readTextFile(path);
        await writeTextFile(path, mergeJsonl(current, merged));
      });
    },
  };
}

export function createBrowserConfigStoreAdapter(): ConfigStorePort {
  return {
    getConfig: () => get<AppConfig>(CONFIG_KEY),
    saveConfig: (cfg: AppConfig) => set(CONFIG_KEY, cfg),
  };
}

export function createBrowserConnectionStoreAdapter(): ConnectionStorePort {
  return {
    async getConnections(): Promise<DataConnection[]> {
      const stored = await get<unknown>(CONNECTIONS_KEY);
      if (!Array.isArray(stored)) return [];
      return stored.flatMap((entry) => {
        const parsed = DataConnectionSchema.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      });
    },

    async saveConnections(connections: DataConnection[]): Promise<void> {
      await set(
        CONNECTIONS_KEY,
        [...connections].sort((a, b) => a.name.localeCompare(b.name, 'sv'))
      );
    },
  };
}

export function createBrowserShaCacheAdapter(): ShaCachePort {
  return {
    async getShas(): Promise<Record<string, string>> {
      return (await get<Record<string, string>>(SHA_CACHE_KEY)) ?? {};
    },
    async saveShas(shas: Record<string, string>): Promise<void> {
      await set(SHA_CACHE_KEY, shas);
    },
  };
}
