export interface ClientSettings {
  server: string;
  room: string;
  name: string;
}

export interface SettingsStore {
  load(): ClientSettings;
  saveServer(server: string): void;
  saveLastRoom(room: string, name: string): void;
}
