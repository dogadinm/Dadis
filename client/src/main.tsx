import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { BrowserAudioDevices } from "./adapters/BrowserAudioDevices";
import { BrowserTalkKey } from "./adapters/BrowserTalkKey";
import { DesktopTalkKey } from "./adapters/DesktopTalkKey";
import App from "./app/App";
import { DadisRoomAccessProvider } from "./adapters/DadisRoomAccessProvider";
import { LocalSettingsStore } from "./adapters/LocalSettingsStore";
import { defaultServerUrl } from "./adapters/defaultServerUrl";
import { LiveKitEngine } from "./features/voice/engine/LiveKitEngine";
import { VoiceSession } from "./voice";
import "./styles.css";
import "./features/settings/audio.css";

const devices = new BrowserAudioDevices();
const shortcut =
  isTauri() && navigator.userAgent.includes("Windows") ? new DesktopTalkKey() : new BrowserTalkKey();
const defaultServer = defaultServerUrl();
const settingsStore = new LocalSettingsStore(defaultServer);

function createSession(server: string) {
  return new VoiceSession({
    access: new DadisRoomAccessProvider(server),
    createEngine: (events) => new LiveKitEngine(events),
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App
      devices={devices}
      shortcut={shortcut}
      defaultServer={defaultServer}
      settingsStore={settingsStore}
      createSession={createSession}
    />
  </StrictMode>,
);
