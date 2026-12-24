import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { lobbyToken } from "./adapters/dadis/accessCodes";
import { DadisAccount } from "./adapters/dadis/DadisAccount";
import { DadisLobby } from "./adapters/dadis/DadisLobby";
import { defaultServerUrl } from "./adapters/defaultServerUrl";
import { LiveKitVoiceAccess } from "./adapters/livekit/LiveKitVoiceAccess";
import { createAccountStore } from "./adapters/platform/accountStore";
import { BrowserAudioDevices } from "./adapters/platform/BrowserAudioDevices";
import { BrowserTalkShortcut } from "./adapters/platform/BrowserTalkShortcut";
import { DesktopTalkShortcut } from "./adapters/platform/DesktopTalkShortcut";
import { DesktopUpdate } from "./adapters/platform/DesktopUpdate";
import { LocalSettingsStore } from "./adapters/platform/LocalSettingsStore";
import { loadPinnedServer } from "./adapters/platform/pinnedServer";
import { playCallSound } from "./adapters/platform/playCallSound";
import { voiceBackendSelector } from "./adapters/voiceBackend";
import App from "./app/App";
import { Diagnostics } from "./features/diagnostics/Diagnostics";
import { CallSounds } from "./features/voice/CallSounds";
import { LiveKitEngine } from "./features/voice/engine/livekit/LiveKitEngine";
import { VoiceSession, type VoiceEvents } from "./voice";
import { version } from "../package.json";

// Shared styles first, then every feature. Later files may refine the earlier ones.
import "./styles.css";
import "./app/app.css";
import "./features/rooms/rooms.css";
import "./features/voice/components/voice.css";
import "./features/settings/settings.css";
import "./features/settings/audio.css";
import "./features/lobby/lobby.css";
import "./features/account/account.css";
import "./features/diagnostics/diagnostics.css";
import "./features/update/update.css";

// The only place that knows every concrete class. The rest of the client depends on interfaces.
const diagnostics = new Diagnostics({ version, system: navigator.userAgent });
const devices = new BrowserAudioDevices();
const shortcut =
  isTauri() && navigator.userAgent.includes("Windows")
    ? new DesktopTalkShortcut()
    : new BrowserTalkShortcut();
const pinned = await loadPinnedServer();
const defaultServer = pinned?.url ?? defaultServerUrl();
const settingsStore = new LocalSettingsStore(defaultServer);
const callSounds = new CallSounds((sound) => {
  void playCallSound(sound, settingsStore.load().audio.outputId);
});
const accountStore = createAccountStore();
const accounts = new Map<string, DadisAccount>();

// Only Dadis.exe for friends knows where its updates are.
const update =
  pinned &&
  new DesktopUpdate(async () => {
    const account = accountOn(pinned.url);
    await loaded(account);
    return account.token() ?? lobbyToken(pinned.lobbyCode);
  });

const selectBackend = voiceBackendSelector(
  {
    // The server for friends, usually on a VPS.
    vps: {
      createAccount: accountOn,
      createLobby: (server) => watched(new DadisLobby(server, accountOn(server).token)),
      createAccess: (server) => new LiveKitVoiceAccess(server),
      createEngine,
    },
    // The local server for development has rooms instead of a lobby.
    livekit: {
      createAccess: (server) => new LiveKitVoiceAccess(server),
      createEngine,
    },
  },
  pinned ? "vps" : import.meta.env.VITE_DADIS_VOICE_BACKEND,
);

function createEngine(events: VoiceEvents) {
  return new LiveKitEngine(events, settingsStore, diagnostics);
}

function pinnedCode(server: string) {
  return server === pinned?.url ? pinned.lobbyCode : undefined;
}

// The lobby and the settings must see the same account.
function accountOn(server: string) {
  let account = accounts.get(server);
  if (!account) {
    account = new DadisAccount(server, accountStore, pinnedCode(server));
    diagnostics.watchAccount(account);
    accounts.set(server, account);
  }
  return account;
}

// The application opens the account by itself, this only waits for the result.
function loaded(account: DadisAccount) {
  return new Promise<void>((resolve) => {
    const check = () => {
      if (account.getSnapshot().phase === "loading") return;
      unsubscribe();
      resolve();
    };
    const unsubscribe = account.subscribe(check);
    check();
  });
}

function watched(lobby: DadisLobby) {
  diagnostics.watchLobby(lobby);
  return lobby;
}

function createSession(server: string) {
  const { createAccess, createEngine } = selectBackend(server);
  const session = new VoiceSession({ access: createAccess(server), createEngine });
  diagnostics.watchSession(session);
  callSounds.watch(session);
  return session;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App
      diagnostics={diagnostics}
      devices={devices}
      shortcut={shortcut}
      update={update}
      defaultServer={defaultServer}
      pinnedServer={!!pinned}
      settingsStore={settingsStore}
      createSession={createSession}
      createAccount={(server) => selectBackend(server).createAccount?.(server)}
      createLobby={(server) => selectBackend(server).createLobby?.(server)}
    />
  </StrictMode>,
);
