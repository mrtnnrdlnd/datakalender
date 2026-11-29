import { isValidPartitionKey } from '../time';

const DATA_DIR = 'data';
const EVENTS_FILE = 'events.jsonl';

function isDirectoryHandle(handle: FileSystemHandle): handle is FileSystemDirectoryHandle {
  return handle.kind === 'directory';
}

function isNotFound(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === 'NotFoundError'
    : error instanceof Error && error.name === 'NotFoundError';
}

async function getDataRoot(create = true): Promise<FileSystemDirectoryHandle> {
  const storage = navigator.storage;
  if (typeof storage.getDirectory !== 'function') {
    throw new Error('Webbläsaren saknar stöd för OPFS (Origin Private File System).');
  }
  const root = await storage.getDirectory();
  return root.getDirectoryHandle(DATA_DIR, { create });
}

export interface PartitionFileInfo {
  key: string;
  path: string;
  handle: FileSystemFileHandle;
}

/** Lists every `data/year=YYYY/month=MM/events.jsonl` in OPFS. */
export async function listPartitionFiles(): Promise<PartitionFileInfo[]> {
  const root = await getDataRoot(false).catch((error: unknown) => {
    if (isNotFound(error)) return null;
    throw error;
  });
  if (!root) return [];

  const files: PartitionFileInfo[] = [];
  for await (const yearHandle of root.values()) {
    if (!isDirectoryHandle(yearHandle) || !/^year=\d{4}$/.test(yearHandle.name)) continue;
    for await (const monthHandle of yearHandle.values()) {
      if (!isDirectoryHandle(monthHandle) || !/^month=\d{2}$/.test(monthHandle.name)) continue;
      let fileHandle: FileSystemFileHandle;
      try {
        fileHandle = await monthHandle.getFileHandle(EVENTS_FILE, { create: false });
      } catch (error) {
        if (isNotFound(error)) continue;
        throw error;
      }
      const key = `${yearHandle.name}/${monthHandle.name}`;
      if (!isValidPartitionKey(key)) continue;
      files.push({ key, path: `${DATA_DIR}/${key}/${EVENTS_FILE}`, handle: fileHandle });
    }
  }
  files.sort((a, b) => a.key.localeCompare(b.key));
  return files;
}

export async function readFileText(handle: FileSystemFileHandle): Promise<string> {
  const file = await handle.getFile();
  return file.text();
}

export async function readPartitionText(key: string): Promise<string | null> {
  if (!isValidPartitionKey(key)) throw new Error(`Ogiltig partition: ${key}`);
  const root = await getDataRoot(false).catch(() => null);
  if (!root) return null;
  const [yearName, monthName] = key.split('/');
  try {
    const yearHandle = await root.getDirectoryHandle(yearName, { create: false });
    const monthHandle = await yearHandle.getDirectoryHandle(monthName, { create: false });
    const fileHandle = await monthHandle.getFileHandle(EVENTS_FILE, { create: false });
    return await readFileText(fileHandle);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

async function getPartitionDirectory(key: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  if (!isValidPartitionKey(key)) throw new Error(`Ogiltig partition: ${key}`);
  const root = await getDataRoot(create);
  const [yearName, monthName] = key.split('/');
  const yearHandle = await root.getDirectoryHandle(yearName, { create });
  return yearHandle.getDirectoryHandle(monthName, { create });
}

export async function writePartitionText(key: string, text: string): Promise<void> {
  const monthHandle = await getPartitionDirectory(key, true);
  if (!monthHandle) return;
  if (text.trim() === '') {
    try {
      await monthHandle.removeEntry(EVENTS_FILE);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    return;
  }
  const fileHandle = await monthHandle.getFileHandle(EVENTS_FILE, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(text);
  } finally {
    await writable.close();
  }
}

export async function removePartitionFile(key: string): Promise<void> {
  await writePartitionText(key, '');
}

export async function storageEstimate(): Promise<{ usage: number; quota: number; persisted: boolean }> {
  if (typeof navigator.storage.estimate !== 'function') {
    return { usage: 0, quota: 0, persisted: false };
  }
  const estimate = await navigator.storage.estimate();
  const persisted =
    typeof navigator.storage.persisted === 'function' ? await navigator.storage.persisted() : false;
  return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0, persisted };
}
