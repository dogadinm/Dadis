import type { ClientSettings, SettingsStore } from "../features/settings/SettingsStore";
import { normalizeServerUrl } from "../shared/serverUrl";
import { trimJoinValue } from "../shared/validation";

const keys = { server: "dadis-server", room: "dadis-room", name: "vc-name" };

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Voice sessions can still run when private browsing disables persistent storage.
  }
}

export class LocalSettingsStore implements SettingsStore {
  private readonly defaultServer: string;

  constructor(defaultServer: string) {
    this.defaultServer = defaultServer;
  }

  load(): ClientSettings {
    return {
      server: this.loadServer(),
      room: read(keys.room) ?? "игры",
      name: read(keys.name) ?? "",
    };
  }

  saveServer(server: string) {
    save(keys.server, normalizeServerUrl(server));
  }

  saveLastRoom(room: string, name: string) {
    save(keys.room, trimJoinValue(room));
    save(keys.name, trimJoinValue(name));
  }

  private loadServer() {
    const saved = read(keys.server);
    if (!saved) return this.defaultServer;
    try {
      return normalizeServerUrl(saved);
    } catch {
      // Older versions may have stored an invalid server URL.
      return this.defaultServer;
    }
  }
}
