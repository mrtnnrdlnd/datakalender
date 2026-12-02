/**
 * En minnesbaserad fejk av OPFS (Origin Private File System) med bara det som appen använder, plus
 * möjlighet att låta ett visst anrop misslyckas. För tester av lagringens felhantering.
 */

type Operation = 'getDirectoryHandle' | 'getFileHandle' | 'getFile' | 'createWritable';

interface CallInfo {
  name: string;
  create: boolean;
}

interface PlannedFailure {
  operation: Operation;
  error: unknown;
  when?: (info: CallInfo) => boolean;
}

export interface FakeOpfs {
  /** Rotkatalogen, så som navigator.storage.getDirectory() ger den. */
  root: FileSystemDirectoryHandle;
  /** Filens text, eller undefined om den inte finns. Går förbi API:t, så den kan inte misslyckas. */
  read(path: string): string | undefined;
  /** Skapar filen (och katalogerna) direkt. */
  write(path: string, text: string): void;
  /** Låter nästa matchande anrop av `operation` kasta `error`. */
  failNext(operation: Operation, error: unknown, when?: (info: CallInfo) => boolean): void;
}

class Failures {
  private planned: PlannedFailure[] = [];

  add(failure: PlannedFailure) {
    this.planned.push(failure);
  }

  check(operation: Operation, info: CallInfo) {
    const index = this.planned.findIndex(
      (failure) => failure.operation === operation && (failure.when?.(info) ?? true)
    );
    if (index === -1) return;
    const [failure] = this.planned.splice(index, 1);
    throw failure.error;
  }
}

interface FileNode {
  text: string;
}

class FakeFileHandle {
  readonly kind = 'file' as const;

  constructor(
    readonly name: string,
    private readonly node: FileNode,
    private readonly failures: Failures
  ) {}

  async getFile() {
    this.failures.check('getFile', { name: this.name, create: false });
    const text = this.node.text;
    return { text: async () => text };
  }

  async createWritable() {
    this.failures.check('createWritable', { name: this.name, create: true });
    let buffer = '';
    return {
      write: async (content: string) => {
        buffer += content;
      },
      // Som i webbläsaren sparas innehållet först när strömmen stängs.
      close: async () => {
        this.node.text = buffer;
      },
    };
  }
}

type Child = FakeDirectoryHandle | FakeFileHandle;

class FakeDirectoryHandle {
  readonly kind = 'directory' as const;
  readonly children = new Map<string, Child>();
  readonly files = new Map<string, FileNode>();

  constructor(
    readonly name: string,
    private readonly failures: Failures
  ) {}

  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    const create = options?.create ?? false;
    this.failures.check('getDirectoryHandle', { name, create });
    const child = this.children.get(name);
    if (child instanceof FakeDirectoryHandle) return child;
    if (child) throw new DOMException('Namnet är en fil', 'TypeMismatchError');
    if (!create) throw new DOMException(`Hittar inte ${name}`, 'NotFoundError');
    const directory = new FakeDirectoryHandle(name, this.failures);
    this.children.set(name, directory);
    return directory;
  }

  async getFileHandle(name: string, options?: { create?: boolean }) {
    const create = options?.create ?? false;
    this.failures.check('getFileHandle', { name, create });
    const child = this.children.get(name);
    if (child instanceof FakeFileHandle) return child;
    if (child) throw new DOMException('Namnet är en katalog', 'TypeMismatchError');
    if (!create) throw new DOMException(`Hittar inte ${name}`, 'NotFoundError');
    const node: FileNode = { text: '' };
    const file = new FakeFileHandle(name, node, this.failures);
    this.files.set(name, node);
    this.children.set(name, file);
    return file;
  }

  async *entries(): AsyncGenerator<[string, Child]> {
    for (const entry of this.children) yield entry;
  }
}

export function createFakeOpfs(): FakeOpfs {
  const failures = new Failures();
  const root = new FakeDirectoryHandle('', failures);

  const locate = (path: string) => {
    const parts = path.split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) throw new Error(`Ogiltig sökväg: ${path}`);
    return { parts, fileName };
  };

  return {
    root: root as unknown as FileSystemDirectoryHandle,
    read(path) {
      const { parts, fileName } = locate(path);
      let directory: FakeDirectoryHandle = root;
      for (const part of parts) {
        const next = directory.children.get(part);
        if (!(next instanceof FakeDirectoryHandle)) return undefined;
        directory = next;
      }
      return directory.files.get(fileName)?.text;
    },
    write(path, text) {
      const { parts, fileName } = locate(path);
      let directory: FakeDirectoryHandle = root;
      for (const part of parts) {
        let next = directory.children.get(part);
        if (!(next instanceof FakeDirectoryHandle)) {
          next = new FakeDirectoryHandle(part, failures);
          directory.children.set(part, next);
        }
        directory = next;
      }
      const node: FileNode = { text };
      directory.files.set(fileName, node);
      directory.children.set(fileName, new FakeFileHandle(fileName, node, failures));
    },
    failNext(operation, error, when) {
      failures.add({ operation, error, when });
    },
  };
}
