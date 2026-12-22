import { DEFAULT_THRESHOLD_DB } from "../../shared/activation";
import type { AudioRoute } from "../../voice";
import type { TalkKey } from "../voice/TalkShortcut";

export interface AudioSettings extends AudioRoute {
  readonly mode: "open" | "voice" | "ptt";
  readonly thresholdDb: number;
  readonly talkKey: TalkKey;
}

export const defaultAudio: AudioSettings = {
  inputId: "",
  outputId: "",
  mode: "open",
  thresholdDb: DEFAULT_THRESHOLD_DB,
  talkKey: "F8",
};

// The threshold belongs to voice activation. Other microphone modes keep it only as a saved value.
export function voiceThreshold({ mode, thresholdDb }: AudioSettings) {
  return mode === "voice" ? thresholdDb : undefined;
}

export type Accent = "lilac" | "mint" | "sky";

export interface ClientSettings {
  server: string;
  room: string;
  name: string;
  accent: Accent;
  audio: AudioSettings;
}

export interface SettingsStore {
  load(): ClientSettings;
  saveServer(server: string): void;
  saveAudio(audio: AudioSettings): void;
  saveAccent(accent: Accent): void;
  saveName(name: string): void;
  saveLastRoom(room: string, name: string): void;
}
