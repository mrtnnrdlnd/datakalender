import type { StateStorage } from 'zustand/middleware';
import { logWarningOnce } from '../core/log';

/** Webbläsarens localStorage, eller undefined när den saknas eller är blockerad (privat läge m.m.). */
function browserStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch (error) {
    // Att bara läsa `localStorage` kastar i en blockerad kontext.
    logWarningOnce(
      'local-storage-blocked',
      'localStorage är blockerad. Vyerna sparas inte.',
      error
    );
    return undefined;
  }
}

/**
 * Lagring för vyerna i localStorage. Misslyckas den (blockerad, full) fortsätter appen utan att
 * spara, och felet varnas en gång i konsolen i stället för att försvinna tyst. Samma text skrivs
 * inte om, eftersom storen meddelar vid varje ändring.
 */
export function createViewStorage(
  getStorage: () => Storage | undefined = browserStorage
): StateStorage {
  let lastPersisted = '';

  const guard = <T>(action: string, fallback: T, run: (storage: Storage) => T): T => {
    const storage = getStorage();
    if (!storage) return fallback;
    try {
      return run(storage);
    } catch (error) {
      logWarningOnce(
        `local-storage-${action}`,
        `Kunde inte ${action} vyerna i localStorage.`,
        error
      );
      return fallback;
    }
  };

  return {
    getItem: (name) =>
      guard('läsa', null, (storage) => {
        const value = storage.getItem(name);
        lastPersisted = value ?? '';
        return value;
      }),
    setItem: (name, value) => {
      if (value === lastPersisted) return;
      guard('spara', undefined, (storage) => {
        storage.setItem(name, value);
        // Först efter lyckad skrivning: annars försöker nästa ändring igen.
        lastPersisted = value;
      });
    },
    removeItem: (name) =>
      guard('ta bort', undefined, (storage) => {
        storage.removeItem(name);
        lastPersisted = '';
      }),
  };
}
