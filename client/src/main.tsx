import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { BrowserAudioDevices } from "./adapters/BrowserAudioDevices";
import { BrowserTalkKey } from "./adapters/BrowserTalkKey";
import { DesktopTalkKey } from "./adapters/DesktopTalkKey";
import App from "./app/App";
import { DadisRoomAccessProvider } from "./adapters/DadisRoomAccessProvider";
import { LocalSettingsStore } from "./adapters/LocalSettingsStore";
import { DadisLobby } from "./adapters/DadisLobby";
import { defaultServerUrl, pinnedDesktopServer } from "./adapters/defaultServerUrl";
import { LiveKitEngine } from "./features/voice/engine/LiveKitEngine";
import { DadisVoiceAccess } from "./adapters/DadisVoiceAccess";
import { voiceBackendSelector } from "./adapters/voiceBackend";
import { RtcVoiceEngine } from "./features/voice/engine/RtcVoiceEngine";
import { DadisTransport } from "./features/voice/engine/dadis/DadisTransport";
import { Diagnostics } from "./features/diagnostics/Diagnostics";
import { VoiceSession } from "./voice";
import { version } from "../package.json";
import "./styles.css";
import "./features/settings/audio.css";
import "./features/lobby/lobby.css";
import "./features/diagnostics/diagnostics.css";

const diagnostics = new Diagnostics({ version, system: navigator.userAgent });
const devices = new BrowserAudioDevices();
const shortcut =
  isTauri() && navigator.userAgent.includes("Windows") ? new DesktopTalkKey() : new BrowserTalkKey();
const pinned = pinnedDesktopServer();
const defaultServer = defaultServerUrl(pinned ? await invoke<string>("worker_url") : undefined);
const settingsStore = new LocalSettingsStore(defaultServer);

// Load the desktop credential through local IPC only for the pinned server.
const code = pinned
  ? await invoke<string>("lobby_key", { server: defaultServer }).catch(() => "")
  : undefined;
const selectBackend = voiceBackendSelector(
  {
    cloudflare: {
      requiresInvitation: true,
      createLobby: (server) => new DadisLobby(server, server === defaultServer ? code : undefined),
      createAccess: (server) => new DadisVoiceAccess(server),
      createEngine: (events) =>
        new RtcVoiceEngine(events, (callbacks) => new DadisTransport(callbacks, undefined, diagnostics)),
    },
    livekit: {
      requiresInvitation: false,
      createAccess: (server) => new DadisRoomAccessProvider(server),
      createEngine: (events) => new LiveKitEngine(events),
    },
  },
  pinned ? "cloudflare" : import.meta.env.VITE_DADIS_VOICE_BACKEND,
);

function createLobby(server: string) {
  const lobby = selectBackend(server).createLobby?.(server);
  if (lobby) diagnostics.watchLobby(lobby);
  return lobby;
}

function createSession(server: string) {
  const { createAccess, createEngine } = selectBackend(server);
  const session = new VoiceSession({ access: createAccess(server), createEngine });
  diagnostics.watchSession(session);
  return session;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App
      diagnostics={diagnostics}
      devices={devices}
      shortcut={shortcut}
      defaultServer={defaultServer}
      settingsStore={settingsStore}
      createSession={createSession}
      createLobby={createLobby}
      fixedServer={pinned}
      requiresInvitation={(server) => selectBackend(server).requiresInvitation}
    />
  </StrictMode>,
);
