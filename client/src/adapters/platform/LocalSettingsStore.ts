import {
  defaultAudio,
  type AudioSettings,
  type Accent,
  type ClientSettings,
  type SettingsStore,
} from "../../features/settings/SettingsStore";
import { talkKeys } from "../../features/voice/TalkShortcut";
import type { VolumeStore } from "../../features/voice/VolumeStore";
import { normalizeThresholdDb } from "../../shared/activation";
import { normalizeServerUrl } from "../../shared/serverUrl";
import { trimJoinValue } from "../../shared/validation";
import { MAX_VOLUME } from "../../voice";

const keys = {
  audio: "dadis-audio",
  server: "dadis-server",
  room: "dadis-room",
  name: "vc-name",
  accent: "dadis-accent",
  volumes: "dadis-volumes",
};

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

function loadAudio(): AudioSettings {
  try {
    const value = JSON.parse(read(keys.audio) ?? "null");
    if (!value || typeof value !== "object") return defaultAudio;
    // Older clients stored a boolean. Keep their PTT preference on upgrade.
    const mode = value.mode ?? (value.pushToTalk === true ? "ptt" : "open");
    return {
      inputId: typeof value.inputId === "string" ? value.inputId : "",
      outputId: typeof value.outputId === "string" ? value.outputId : "",
      mode: mode === "ptt" || mode === "voice" ? mode : "open",
      thresholdDb: normalizeThresholdDb(value.thresholdDb),
      talkKey: talkKeys.find((key) => key === value.talkKey) ?? defaultAudio.talkKey,
    };
  } catch {
    return defaultAudio;
  }
}

function loadVolumes() {
  const volumes = new Map<string, number>();
  try {
    for (const [person, volume] of Object.entries(JSON.parse(read(keys.volumes) ?? "{}"))) {
      if (typeof volume === "number" && volume >= 0 && volume <= MAX_VOLUME) volumes.set(person, volume);
    }
  } catch {
    // A damaged value is the same as no value.
  }
  return volumes;
}

export class LocalSettingsStore implements SettingsStore, VolumeStore {
  // Read on every change in a call, so it is kept in memory.
  private readonly volumes = loadVolumes();
  private readonly defaultServer: string;

  constructor(defaultServer: string) {
    this.defaultServer = defaultServer;
  }

  load(): ClientSettings {
    const accent = read(keys.accent);
    return {
      server: this.loadServer(),
      audio: loadAudio(),
      accent: accent === "mint" || accent === "sky" ? accent : "lilac",
      room: read(keys.room) ?? "игры",
      name: read(keys.name) ?? "",
    };
  }

  saveAudio({ inputId, outputId, mode, thresholdDb, talkKey }: AudioSettings) {
    save(keys.audio, JSON.stringify({ inputId, outputId, mode, thresholdDb, talkKey }));
  }

  saveAccent(accent: Accent) {
    save(keys.accent, accent);
  }

  saveServer(server: string) {
    save(keys.server, normalizeServerUrl(server));
  }

  saveName(name: string) {
    save(keys.name, trimJoinValue(name));
  }

  saveLastRoom(room: string, name: string) {
    save(keys.room, trimJoinValue(room));
    this.saveName(name);
  }

  loadVolume(person: string) {
    return this.volumes.get(person) ?? 1;
  }

  saveVolume(person: string, volume: number) {
    if (volume === 1) this.volumes.delete(person);
    else this.volumes.set(person, volume);
    save(keys.volumes, JSON.stringify(Object.fromEntries(this.volumes)));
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
