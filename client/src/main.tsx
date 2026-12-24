import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { lobbyToken } from "./adapters/dadis/accessCodes";
import { DadisAccount } from "./adapters/dadis/DadisAccount";
import { DadisLobby } from "./adapters/dadis/DadisLobby";
import { DadisVoiceAccess } from "./adapters/dadis/DadisVoiceAccess";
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
import { DadisTransport } from "./features/voice/engine/dadis/DadisTransport";
import { LiveKitEngine } from "./features/voice/engine/livekit/LiveKitEngine";
import { RtcVoiceEngine } from "./features/voice/engine/rtc/RtcVoiceEngine";
import { VoiceSession } from "./voice";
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

// Only the own server distributes updates.
const update =
  pinned?.kind === "vps"
    ? new DesktopUpdate(async () => {
        const account = accountOn(pinned.url);
        await loaded(account);
        return account.token() ?? lobbyToken(pinned.lobbyCode);
      })
    : undefined;

const selectBackend = voiceBackendSelector(
  {
    // Named after its hosting. The classes speak the Dadis protocol, which any host can serve.
    cloudflare: {
      requiresInvitation: true,
      createLobby: (server) => {
        const code = pinnedCode(server);
        return watched(new DadisLobby(server, code === undefined ? undefined : () => lobbyToken(code)));
      },
      createAccess: (server) => new DadisVoiceAccess(server),
      createEngine: (events) =>
        new RtcVoiceEngine(events, (callbacks) => new DadisTransport(callbacks, undefined, diagnostics)),
    },
    // An own server: the same lobby, but people have accounts and LiveKit carries the voice.
    vps: {
      requiresInvitation: true,
      createAccount: accountOn,
      createLobby: (server) => watched(new DadisLobby(server, accountOn(server).token)),
      createAccess: (server) => new LiveKitVoiceAccess(server),
      createEngine: (events) => new LiveKitEngine(events, settingsStore),
    },
    // The local server for development has rooms instead of a lobby.
    livekit: {
      requiresInvitation: false,
      createAccess: (server) => new LiveKitVoiceAccess(server),
      createEngine: (events) => new LiveKitEngine(events, settingsStore),
    },
  },
  pinned?.kind ?? import.meta.env.VITE_DADIS_VOICE_BACKEND,
);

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
      requiresInvitation={(server) => selectBackend(server).requiresInvitation}
    />
  </StrictMode>,
);
