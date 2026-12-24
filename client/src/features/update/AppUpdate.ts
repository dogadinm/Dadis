export interface UpdateSnapshot {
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
  // Looks now and from time to time later.
  open(): void;
  close(): void;
  // Closes the application and starts the new version.
  install(): void;
}
