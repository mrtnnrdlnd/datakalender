/** Kopia av objektet utan nycklar vars värde är undefined. Null och andra värden behålls. */
export function omitUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined)
  ) as Partial<T>;
}
