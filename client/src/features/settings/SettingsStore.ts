import { DEFAULT_THRESHOLD_DB } from "../../shared/activation";
import type { AudioRoute } from "../../voice";
import type { TalkKey } from "./AudioDevices";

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
  saveName?(name: string): void;
  saveLastRoom(room: string, name: string): void;
}
