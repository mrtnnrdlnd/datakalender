/**
 * Serialisering av asynkrona uppgifter. Behövs där flera `await` i rad läser och skriver
 * samma tillstånd: utan kö kan två anrop läsa samma utgångsläge, och det senare skriver
 * då över det förras ändring.
 */
export interface TaskQueue {
  /** Köar uppgiften. Den startar när allt som köats före är klart, även om det misslyckades. */
  run<T>(task: () => Promise<T>): Promise<T>;
  /** Löses när allt som hittills köats är klart. Kastar aldrig. */
  idle(): Promise<void>;
}

export function createTaskQueue(): TaskQueue {
  let tail: Promise<void> = Promise.resolve();
  return {
    run(task) {
      const result = tail.then(task);
      // Kön går vidare oavsett utfall; felet går bara till den som köade uppgiften.
      tail = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
    idle: () => tail,
  };
}

const fallbackQueues = new Map<string, TaskQueue>();

/**
 * Kör uppgiften med ensamrätt på `name`. Använder Web Locks när de finns, så att även andra
 * flikar och fönster i appen turas om. Annars köas anropen i den här JS-kontexten.
 *
 * Låset går inte att ta om inifrån uppgiften: anropa inte en funktion som själv tar samma lås.
 */
export function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (locks) return locks.request(name, task) as Promise<T>;

  let queue = fallbackQueues.get(name);
  if (!queue) {
    queue = createTaskQueue();
    fallbackQueues.set(name, queue);
  }
  return queue.run(task);
}
