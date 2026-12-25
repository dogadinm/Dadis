import { DEFAULT_THRESHOLD_DB } from "../../shared/activation";
import type { AudioRoute } from "../../voice";
import type { ShortcutKey } from "../voice/Shortcuts";

export interface AudioSettings extends AudioRoute {
  readonly mode: "open" | "voice" | "ptt";
  readonly thresholdDb: number;
  // Held to talk in the mode "ptt".
  readonly talkKey: ShortcutKey;
  // Switches the microphone in the other modes. Off until the user chooses a key.
  readonly muteKey?: ShortcutKey;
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
  accent: Accent;
  audio: AudioSettings;
  // Whether a group opens together with its chat.
  chatOpen: boolean;
}

export interface SettingsStore {
  load(): ClientSettings;
  saveAudio(audio: AudioSettings): void;
  saveAccent(accent: Accent): void;
  saveChatOpen(open: boolean): void;
}
