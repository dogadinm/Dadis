import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { lobbyToken } from "./adapters/dadis/accessCodes";
import { DadisAccount } from "./adapters/dadis/DadisAccount";
import { DadisChat } from "./adapters/dadis/DadisChat";
import { DadisLobby } from "./adapters/dadis/DadisLobby";
import { LiveKitVoiceAccess } from "./adapters/livekit/LiveKitVoiceAccess";
import { createAccountStore } from "./adapters/platform/accountStore";
import { BrowserAudioDevices } from "./adapters/platform/BrowserAudioDevices";
import { BrowserShortcuts } from "./adapters/platform/BrowserShortcuts";
import { findServer } from "./adapters/platform/dadisServer";
import { DesktopShortcuts } from "./adapters/platform/DesktopShortcuts";
import { DesktopUpdate } from "./adapters/platform/DesktopUpdate";
import { LocalSettingsStore } from "./adapters/platform/LocalSettingsStore";
import { playCallSound } from "./adapters/platform/playCallSound";
import { reportCall } from "./adapters/platform/reportCall";
import App from "./app/App";
import { Diagnostics } from "./features/diagnostics/Diagnostics";
import { CallSounds, type CallSound } from "./features/voice/CallSounds";
import { LiveKitEngine } from "./features/voice/engine/livekit/LiveKitEngine";
import { leaveAfterSleep } from "./features/voice/leaveAfterSleep";
import { ReconnectPolicy } from "./shared/ReconnectPolicy";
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
import "./features/chat/chat.css";
import "./features/account/account.css";
import "./features/diagnostics/diagnostics.css";
import "./features/update/update.css";

// The only place that knows every concrete class. The rest of the client depends on interfaces.
const diagnostics = new Diagnostics({ version, system: navigator.userAgent });
const devices = new BrowserAudioDevices();
const shortcuts =
  isTauri() && navigator.userAgent.includes("Windows") ? new DesktopShortcuts() : new BrowserShortcuts();
const settingsStore = new LocalSettingsStore();
const server = await findServer();
const account = new DadisAccount(server.url, createAccountStore(), server.lobbyCode);
const lobby = new DadisLobby(server.url, account.token, account.check);
const chat = new DadisChat(server.url, account.token, lobby);
const session = new VoiceSession({
  access: new LiveKitVoiceAccess(server.url),
  createEngine: (events) => new LiveKitEngine(events, settingsStore, diagnostics),
  rejoin: new ReconnectPolicy(),
});
diagnostics.watchAccount(account);
diagnostics.watchLobby(lobby);
diagnostics.watchSession(session);
const playSound = (sound: CallSound) => {
  void playCallSound(sound, settingsStore.load().audio.outputId);
};
new CallSounds(playSound).watch(session);
leaveAfterSleep(session);
if (isTauri()) reportCall(session);

// Only Dadis.exe can update itself. A local build has no address of updates and finds nothing.
const update =
  isTauri() && !import.meta.env.DEV
    ? new DesktopUpdate(async () => {
        await accountLoaded();
        return account.token() ?? lobbyToken(server.lobbyCode);
      })
    : undefined;

// The application opens the account by itself, this only waits for the result.
function accountLoaded() {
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App
      account={account}
      lobby={lobby}
      chat={chat}
      session={session}
      diagnostics={diagnostics}
      devices={devices}
      shortcuts={shortcuts}
      playSound={playSound}
      settingsStore={settingsStore}
      update={update}
    />
  </StrictMode>,
);
