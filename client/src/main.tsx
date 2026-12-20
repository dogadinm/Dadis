import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./app/App";
import { DadisRoomAccessProvider } from "./adapters/DadisRoomAccessProvider";
import { LocalSettingsStore } from "./adapters/LocalSettingsStore";
import { defaultServerUrl } from "./adapters/defaultServerUrl";
import { LiveKitEngine } from "./features/voice/engine/LiveKitEngine";
import { VoiceSession } from "./voice";
import "./styles.css";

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
    <App defaultServer={defaultServer} settingsStore={settingsStore} createSession={createSession} />
  </StrictMode>,
);
