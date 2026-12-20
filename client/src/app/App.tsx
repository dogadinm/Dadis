import { useEffect, useRef, useState } from "react";
import { CallPanel } from "../features/rooms/CallPanel";
import { JoinForm } from "../features/rooms/JoinForm";
import { ServerSettings } from "../features/settings/ServerSettings";
import type { Accent, SettingsStore } from "../features/settings/SettingsStore";
import { useVoiceSession } from "../features/voice/hooks/useVoiceSession";
import { isMicEnabled, type VoiceSession } from "../voice";
import { errorMessage } from "./voiceMessages";

interface AppProps {
  defaultServer: string;
  settingsStore: SettingsStore;
  createSession: (server: string) => VoiceSession;
}

export default function App({ defaultServer, settingsStore, createSession }: AppProps) {
  const [settings, setSettings] = useState(() => settingsStore.load());
  const { server, name, room, accent } = settings;
  const [session, setSession] = useState(() => createSession(server));
  const [startMic, setStartMic] = useState(true);
  const { call, phase, busy, error } = useVoiceSession(session);
  const micOn = isMicEnabled(call);
  const switching = useRef(false);

  useEffect(
    () => () => {
      // A pending room switch must never start capture after the owner has unmounted.
      switching.current = false;
    },
    [session],
  );

  function changeSettings(address: string, color: Accent) {
    if (server !== address && phase === "disconnected") {
      settingsStore.saveServer(address);
      setSession(createSession(address));
    }
    settingsStore.saveAccent(color);
    setSettings({ ...settings, accent: color, server: phase === "disconnected" ? address : server });
  }

  function edit(fields: { name: string } | { room: string }) {
    session.clearError();
    setSettings({ ...settings, ...fields });
  }

  async function join(target: string, user: string, micEnabled: boolean) {
    if (!(await session.join(target, user, { micEnabled }))) return;
    const active = session.getSnapshot().call;
    if (active) {
      settingsStore.saveLastRoom(active.room, active.name);
      setSettings((current) => ({ ...current, room: active.room, name: active.name }));
    }
  }

  async function switchRoom(target: string) {
    if (!call || phase !== "connected" || busy || switching.current) return;
    switching.current = true;
    setStartMic(micOn);
    await session.leave();
    if (!switching.current) return;
    switching.current = false;
    if (session.getSnapshot().error) return;
    setSettings((current) => ({ ...current, room: target }));
    await join(target, call.name, micOn);
  }

  return (
    <div className="app" data-accent={accent}>
      <header>
        <div className="brand">
          <img src="/dadis.svg" alt="" />
          Dadis
        </div>
        <ServerSettings
          server={server}
          defaultServer={defaultServer}
          accent={accent}
          locked={phase !== "disconnected"}
          onSave={changeSettings}
        />
      </header>
      <main>
        {call ? (
          <CallPanel
            call={call}
            busy={busy}
            reconnecting={phase === "reconnecting"}
            onMic={(enabled) => session.setMicEnabled(enabled)}
            onAudio={(deafened) => session.setDeafened(deafened)}
            onVolumeChange={(id, value) => session.setUserVolume(id, value)}
            onRetryPlayback={() => session.retryPlayback()}
            onSwitch={switchRoom}
            onLeave={() => session.leave()}
          />
        ) : (
          <JoinForm
            name={name}
            room={room}
            joining={phase === "connecting"}
            leaving={phase === "disconnecting"}
            micOn={startMic}
            onMic={() => {
              setStartMic(!startMic);
              session.clearError();
            }}
            onNameChange={(value) => edit({ name: value })}
            onRoomChange={(value) => edit({ room: value })}
            onJoin={() => join(room, name, startMic)}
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
