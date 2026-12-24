export interface UpdateSnapshot {
  // Dadis has just been opened and is looking for a new version or installing it.
  readonly starting: boolean;
  // The newer version, once one is found.
  readonly version: string | null;
  // Percents while it is being downloaded and installed.
  readonly progress: number | null;
  readonly failed: boolean;
}

// Looks for new versions of the application itself. A web page does not need it.
export interface AppUpdate {
  getSnapshot(): UpdateSnapshot;
  subscribe(listener: () => void): () => void;
  // Looks now and installs a new version at once. Later it only looks from time to time.
  open(): void;
  close(): void;
  // Closes the application and starts the new version.
  install(): void;
}
