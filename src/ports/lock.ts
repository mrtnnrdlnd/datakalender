/** Exklusivt lås över asynkrona operationer och webbläsarflikar (Web Locks med kö-fallback). */
export interface LockPort {
  withLock<T>(name: string, task: () => Promise<T>): Promise<T>;
}
