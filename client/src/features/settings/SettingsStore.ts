export type Accent = "lilac" | "mint" | "sky";

export interface ClientSettings {
  server: string;
  room: string;
  name: string;
  accent: Accent;
}

export interface SettingsStore {
  load(): ClientSettings;
  saveServer(server: string): void;
  saveAccent(accent: Accent): void;
  saveLastRoom(room: string, name: string): void;
}
