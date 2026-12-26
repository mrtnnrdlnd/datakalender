export interface SyncResult {
  /** Alla sökvägar som synkades (hämtade och/eller uppladdade). */
  syncedPaths: string[];
  /** Fjärrsökvägar som gav nya eller uppdaterade lokala rader. */
  pulledPaths: string[];
  /** Sökvägar som skrevs upp till fjärrkällan. */
  pushedPaths: string[];
  /** Lokala partitioner vars innehåll ändrades och behöver uppdateras i frågemotorn. */
  changedLocalPaths: string[];
}

/** Tvåvägssynk mot extern lagring (t.ex. GitHub-repo). */
export interface SyncPort {
  sync(commitMessage?: string): Promise<SyncResult>;
}
