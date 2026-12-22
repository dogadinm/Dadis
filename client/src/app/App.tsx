import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Diagnostics } from "../features/diagnostics/Diagnostics";
import type { Lobby } from "../features/lobby/Lobby";
import { LobbyView } from "../features/lobby/LobbyView";
import { CallPanel } from "../features/rooms/CallPanel";
import { JoinForm } from "../features/rooms/JoinForm";
import { ServerSettings } from "../features/settings/ServerSettings";
import type { AudioDevices, TalkShortcut } from "../features/settings/AudioDevices";
import type { Accent, AudioSettings, SettingsStore } from "../features/settings/SettingsStore";
import { useVoiceSession } from "../features/voice/hooks/useVoiceSession";
import { isMicEnabled, type VoiceSession } from "../voice";
import { errorMessage } from "./voiceMessages";

const noLobby = () => undefined;
const noSubscription = () => noLobby;

interface AppProps {
  diagnostics?: Diagnostics;
  createLobby?: (server: string) => Lobby | undefined;
  fixedServer?: boolean;
  devices: AudioDevices;
  shortcut: TalkShortcut;
  defaultServer: string;
  settingsStore: SettingsStore;
  createSession: (server: string) => VoiceSession;
  requiresInvitation?: (server: string) => boolean;
}

export default function App({
  defaultServer,
  fixedServer = false,
  createLobby,
  settingsStore,
  createSession,
  requiresInvitation,
  diagnostics,
  devices,
  shortcut,
}: AppProps) {
  const [settings, setSettings] = useState(() => {
    const saved = { ...settingsStore.load() };
    if (fixedServer) {
      saved.server = defaultServer;
      if (!saved.name.trim() || Array.from(saved.name).length > 32 || /\p{Cc}/u.test(saved.name))
        saved.name = "Гость " + (1000 + Math.floor(Math.random() * 9000));
    }
    if (devices.supportsOutput) return saved;
    return { ...saved, audio: { ...saved.audio, outputId: "" } };
  });
  const { server, name, room, accent, audio } = settings;
  const lobby = useMemo(() => createLobby?.(server), [createLobby, server]);
  const lobbyState = useSyncExternalStore(
    lobby?.subscribe ?? noSubscription,
    lobby?.getSnapshot ?? noLobby,
  );
  useEffect(() => {
    if (fixedServer || lobbyState?.phase === "online") settingsStore.saveName?.(name);
  }, [lobbyState?.phase, name, settingsStore, fixedServer]);

  const needsInvitation = requiresInvitation?.(server) ?? false;
  const { inputId, outputId, mode, talkKey } = audio;
  const pushToTalk = mode === "ptt";
  const voiceThresholdDb = mode === "voice" ? audio.thresholdDb : undefined;
  const [session, setSession] = useState(() => createSession(server));
  const [startMic, setStartMic] = useState(true);
  const voice = useVoiceSession(session);
  const { call, phase, busy, error } = voice;
  const onHold = useCallback(
    (held: boolean) => {
      void session.setTalking(held);
    },
    [session],
  );
  const micOn = isMicEnabled(call);
  const switching = useRef(false);

  useEffect(
    () => () => {
      // A pending room switch must never start capture after the owner has unmounted.
      switching.current = false;
    },
    [session],
  );

  async function changeSettings(address: string, color: Accent, next: AudioSettings, nickname?: string) {
    if (address !== server && (fixedServer || (lobby && lobby.getSnapshot().phase !== "offline")))
      return false;
    const state = session.getSnapshot();
    if (state.phase === "connected" && !state.busy) {
      // Switching modes must never leave the old open mic transmitting.
      if (next.mode === "ptt" && mode === "open" && isMicEnabled(state.call)) {
        await session.setMicEnabled(false);
        const current = session.getSnapshot();
        if (current.phase !== "connected" || isMicEnabled(current.call)) return false;
      }
      const routeChanged = inputId !== next.inputId || outputId !== next.outputId;
      if (routeChanged) {
        const applied = await session.setDevices({ inputId: next.inputId, outputId: next.outputId });
        if (!applied) return false;
      }
      const threshold = next.mode === "voice" ? next.thresholdDb : undefined;
      if (threshold !== voiceThresholdDb && !(await session.setVoiceActivation(threshold ?? null))) {
        if (routeChanged) await session.setDevices({ inputId, outputId });
        return false;
      }
    } else if (state.phase !== "disconnected") return false;
    if (server !== address && state.phase === "disconnected") {
      settingsStore.saveServer(address);
      setSession(createSession(address));
    }
    settingsStore.saveAccent(color);
    settingsStore.saveAudio(next);
    if (mode !== next.mode && (next.mode === "ptt" || mode !== "open")) setStartMic(false);
    setSettings((current) => ({
      ...current,
      audio: next,
      name: nickname ?? current.name,
      accent: color,
      server: state.phase === "disconnected" ? address : server,
    }));
    return true;
  }

  function edit(fields: { name: string } | { room: string }) {
    session.clearError();
    setSettings({ ...settings, ...fields });
  }

  async function join(target: string, user: string, micEnabled: boolean, invitation?: string) {
    const joined = await session.join(target, user, {
      ...(invitation && { invitation }),
      micEnabled: !pushToTalk && micEnabled,
      voiceThresholdDb,
      devices: inputId || outputId ? { inputId, outputId } : undefined,
    });
    if (!joined || lobby) return;
    const active = session.getSnapshot().call;
    if (active) {
      settingsStore.saveLastRoom(active.room, active.name);
      setSettings((current) => ({ ...current, room: active.room, name: active.name }));
    }
  }

  async function switchRoom(target: string, invitation?: string) {
    if (!call || phase !== "connected" || busy || switching.current) return;
    switching.current = true;
    setStartMic(micOn);
    await session.leave();
    if (!switching.current) return;
    switching.current = false;
    if (session.getSnapshot().error) return;
    setSettings((current) => ({ ...current, room: target }));
    await join(target, call.name, micOn, invitation);
  }

  const groupName = lobbyState?.groups.find((group) => group.id === call?.room)?.name;
  const panel = call && (
    <CallPanel
      requiresInvitation={needsInvitation}
      talk={pushToTalk ? { keyCode: talkKey, shortcut, onHold } : undefined}
      call={lobby ? { ...call, room: groupName ?? "Группа" } : call}
      busy={busy}
      reconnecting={phase === "reconnecting"}
      onMic={(enabled) => session.setMicEnabled(enabled)}
      onAudio={(deafened) => session.setDeafened(deafened)}
      onVolumeChange={(id, value) => session.setUserVolume(id, value)}
      onRetryPlayback={() => session.retryPlayback()}
      onSwitch={lobby ? undefined : switchRoom}
      onLeave={() => {
        if (lobby) setStartMic(micOn);
        void session.leave();
      }}
    />
  );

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
          fixedServer={fixedServer}
          nickname={fixedServer || lobbyState?.phase === "online" ? name : undefined}
          inCall={!!call}
          accent={accent}
          audio={audio}
          devices={devices}
          diagnostics={diagnostics}
          globalKey={shortcut.global}
          micOn={micOn}
          disabled={busy || (phase !== "disconnected" && phase !== "connected")}
          locked={phase !== "disconnected" || (!!lobbyState && lobbyState.phase !== "offline")}
          onSave={changeSettings}
        />
      </header>
      <main>
        {lobby && lobbyState ? (
          <LobbyView
            automatic={fixedServer}
            key={server}
            lobby={lobby}
            state={lobbyState}
            session={session}
            voice={voice}
            name={name}
            onNameChange={(name) => edit({ name })}
            startMic={startMic}
            onStartMic={setStartMic}
            talkKey={pushToTalk ? talkKey : undefined}
            onJoin={(id, mic, token) => join(id, name, mic, token)}
          >
            {panel}
          </LobbyView>
        ) : (
          (panel ?? (
            <JoinForm
              key={server}
              requiresInvitation={needsInvitation}
              name={name}
              room={room}
              joining={phase === "connecting"}
              leaving={phase === "disconnecting"}
              voiceMode={mode === "voice"}
              talkKey={pushToTalk ? talkKey : undefined}
              micOn={!pushToTalk && startMic}
              onMic={() => {
                setStartMic(!startMic);
                session.clearError();
              }}
              onNameChange={(value) => edit({ name: value })}
              onRoomChange={(value) => edit({ room: value })}
              onInvitationChange={() => session.clearError()}
              onJoin={(invitation) => join(room, name, startMic, invitation)}
              onCancel={() => session.leave()}
            />
          ))
        )}
        {error && (
          <p role="alert" id="status" className="error">
            {errorMessage(error, needsInvitation && !lobby)}
          </p>
        )}
      </main>
    </div>
  );
}
