/**
 * Liten logg för fel som appen avsiktligt inte låter stoppa något (en trasig rad, lagring som inte
 * går att nå). De ska synas i webbläsarens konsol i stället för att försvinna tyst.
 */

const reported = new Set<string>();

/** Varnar i konsolen. */
export function logWarning(message: string, detail?: unknown): void {
  if (detail === undefined) console.warn(`[datakalender] ${message}`);
  else console.warn(`[datakalender] ${message}`, detail);
}

/**
 * Varnar högst en gång per `key`. För fel som upprepas vid varje uppdatering eller varje tangenttryck,
 * där en rad per händelse bara skulle dränka konsolen.
 */
export function logWarningOnce(key: string, message: string, detail?: unknown): void {
  if (reported.has(key)) return;
  reported.add(key);
  logWarning(message, detail);
}

/** Läsbar text för ett fel av okänd typ. */
export function errorMessage(error: unknown, fallback = 'Okänt fel'): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return fallback;
}

/** För tester: glöm vilka engångsvarningar som redan gjorts. */
export function resetLoggedWarnings(): void {
  reported.clear();
}
