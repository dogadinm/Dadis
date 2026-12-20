import { useState } from "react";
import { JoinForm } from "../features/rooms/JoinForm";
import { ServerSettings } from "../features/settings/ServerSettings";
import { CallControls } from "../features/voice/components/CallControls";
import { ParticipantList } from "../features/voice/components/ParticipantList";
import type { SettingsStore } from "../features/settings/SettingsStore";
import { useVoiceSession } from "../features/voice/hooks/useVoiceSession";
import { isMicEnabled, type VoiceSession } from "../voice";
import { errorMessage } from "./voiceMessages";

function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
        <rect width="32" height="32" rx="10" fill="currentColor" />
        <path
          d="M6 14v4 M11 10v12 M16 6v20 M21 11v10 M26 13.5v5"
          stroke="#151327"
          strokeWidth="2.7"
          strokeLinecap="round"
        />
      </svg>
      Dadis
    </div>
  );
}

interface AppProps {
  defaultServer: string;
  settingsStore: SettingsStore;
  createSession: (server: string) => VoiceSession;
}

export default function App({ defaultServer, settingsStore, createSession }: AppProps) {
  const [settings, setSettings] = useState(() => settingsStore.load());
  const { server, name, room } = settings;
  const [session, setSession] = useState(() => createSession(server));
  const { call, phase, busy, error } = useVoiceSession(session);
  const micOn = isMicEnabled(call);
  const reconnecting = phase === "reconnecting";

  function changeServer(value: string) {
    settingsStore.saveServer(value);
    setSettings({ ...settings, server: value });
    setSession(createSession(value));
  }

  async function join() {
    if (!(await session.join(room, name))) return;
    const active = session.getSnapshot().call;
    if (active) settingsStore.saveLastRoom(active.room, active.name);
  }

  return (
    <div className="app">
      <header>
        <Brand />
        {call && (
          <span role="status" className={reconnecting ? "connected reconnecting" : "connected"}>
            {reconnecting ? "Переподключение…" : "На связи"}
          </span>
        )}
        {phase === "disconnected" && (
          <ServerSettings server={server} defaultServer={defaultServer} onSave={changeServer} />
        )}
      </header>

      <main>
        {call ? (
          <section id="call-panel" aria-labelledby="room-title">
            <ParticipantList
              room={call.room}
              members={call.members}
              onVolumeChange={(id, value) => session.setUserVolume(id, value)}
            />
            <CallControls
              disabled={busy || reconnecting}
              micOn={micOn}
              deafened={call.deafened}
              playbackBlocked={call.playbackBlocked}
              onMic={() => session.setMicEnabled(!micOn)}
              onAudio={() => session.setDeafened(!call.deafened)}
              onRetryPlayback={() => session.retryPlayback()}
              onLeave={() => session.leave()}
            />
          </section>
        ) : (
          <JoinForm
            name={name}
            room={room}
            joining={phase === "connecting"}
            leaving={phase === "disconnecting"}
            onNameChange={(value) => setSettings({ ...settings, name: value })}
            onRoomChange={(value) => setSettings({ ...settings, room: value })}
            onJoin={join}
            onCancel={() => session.leave()}
          />
        )}
        {error && (
          <p role="alert" id="status" className="error">
            {errorMessage(error)}
          </p>
        )}
      </main>
    </div>
  );
}
