import type { AudioRoute } from "../../voice";
import type { TalkKey } from "./AudioDevices";

export interface AudioSettings extends AudioRoute {
  readonly pushToTalk: boolean;
  readonly talkKey: TalkKey;
}

export const defaultAudio: AudioSettings = {
  inputId: "",
  outputId: "",
  pushToTalk: false,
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
  saveLastRoom(room: string, name: string): void;
}
