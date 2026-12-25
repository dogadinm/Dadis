import {
  defaultAudio,
  type AudioSettings,
  type Accent,
  type ClientSettings,
  type SettingsStore,
} from "../../features/settings/SettingsStore";
import { shortcutKeys } from "../../features/voice/Shortcuts";
import type { VolumeStore } from "../../features/voice/VolumeStore";
import { normalizeThresholdDb } from "../../shared/activation";
import { MAX_VOLUME } from "../../voice";

const keys = {
  audio: "dadis-audio",
  accent: "dadis-accent",
  chat: "dadis-chat-open",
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

const asKey = (value: unknown) => shortcutKeys.find((key) => key === value);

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
      talkKey: asKey(value.talkKey) ?? defaultAudio.talkKey,
      muteKey: asKey(value.muteKey),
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

  load(): ClientSettings {
    const accent = read(keys.accent);
    return {
      audio: loadAudio(),
      accent: accent === "mint" || accent === "sky" ? accent : "lilac",
      chatOpen: read(keys.chat) === "true",
    };
  }

  saveAudio({ inputId, outputId, mode, thresholdDb, talkKey, muteKey }: AudioSettings) {
    const audio = { inputId, outputId, mode, thresholdDb, talkKey, muteKey };
    save(keys.audio, JSON.stringify(audio));
  }

  saveAccent(accent: Accent) {
    save(keys.accent, accent);
  }

  saveChatOpen(open: boolean) {
    save(keys.chat, String(open));
  }

  loadVolume(person: string) {
    return this.volumes.get(person) ?? 1;
  }

  saveVolume(person: string, volume: number) {
    if (volume === 1) this.volumes.delete(person);
    else this.volumes.set(person, volume);
    save(keys.volumes, JSON.stringify(Object.fromEntries(this.volumes)));
  }
}
