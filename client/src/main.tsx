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
import { DadisVoiceAccess } from "./adapters/DadisVoiceAccess";
import { voiceBackendSelector } from "./adapters/voiceBackend";
import { RtcVoiceEngine } from "./features/voice/engine/RtcVoiceEngine";
import { DadisTransport } from "./features/voice/engine/dadis/DadisTransport";
import { VoiceSession } from "./voice";
import "./styles.css";
import "./features/settings/audio.css";

const devices = new BrowserAudioDevices();
const shortcut =
  isTauri() && navigator.userAgent.includes("Windows") ? new DesktopTalkKey() : new BrowserTalkKey();
const defaultServer = defaultServerUrl();
const settingsStore = new LocalSettingsStore(defaultServer);

const selectBackend = voiceBackendSelector(
  {
    cloudflare: {
      requiresInvitation: true,
      createAccess: (server) => new DadisVoiceAccess(server),
      createEngine: (events) => new RtcVoiceEngine(events, (callbacks) => new DadisTransport(callbacks)),
    },
    livekit: {
      requiresInvitation: false,
      createAccess: (server) => new DadisRoomAccessProvider(server),
      createEngine: (events) => new LiveKitEngine(events),
    },
  },
  import.meta.env.VITE_DADIS_VOICE_BACKEND,
);

function createSession(server: string) {
  const { createAccess, createEngine } = selectBackend(server);
  return new VoiceSession({ access: createAccess(server), createEngine });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App
      devices={devices}
      shortcut={shortcut}
      defaultServer={defaultServer}
      settingsStore={settingsStore}
      createSession={createSession}
      requiresInvitation={(server) => selectBackend(server).requiresInvitation}
    />
  </StrictMode>,
);
