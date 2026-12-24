import { useCallback, useEffect, useRef, useState } from "react";
import type { Account } from "../features/account/Account";
import { AccountEntry } from "../features/account/AccountEntry";
import { accountMessages } from "../features/account/accountMessages";
import { useAccount } from "../features/account/useAccount";
import type { Diagnostics } from "../features/diagnostics/Diagnostics";
import type { Lobby } from "../features/lobby/Lobby";
import { LobbyView } from "../features/lobby/LobbyView";
import { useLobby } from "../features/lobby/useLobby";
import { CallPanel } from "../features/rooms/CallPanel";
import { JoinForm } from "../features/rooms/JoinForm";
import { applyAudioSettings } from "../features/settings/applyAudioSettings";
import type { AudioDevices } from "../features/settings/AudioDevices";
import { SettingsDialog, type SettingsChange } from "../features/settings/SettingsDialog";
import { voiceThreshold, type SettingsStore } from "../features/settings/SettingsStore";
import type { AppUpdate } from "../features/update/AppUpdate";
import { UpdateBanner } from "../features/update/UpdateBanner";
import { UpdateScreen } from "../features/update/UpdateScreen";
import { useUpdate } from "../features/update/useUpdate";
import type { TalkShortcut } from "../features/voice/TalkShortcut";
import { useVoiceSession } from "../features/voice/useVoiceSession";
import { isMicEnabled, type VoiceSession } from "../voice";
import { isGuestName, loadSettings } from "./loadSettings";
import { errorMessage } from "./voiceMessages";

interface AppProps {
  diagnostics?: Diagnostics;
  createAccount?: (server: string) => Account | undefined;
  createLobby?: (server: string) => Lobby | undefined;
  // The default server is the only one, as in Dadis.exe for friends.
  pinnedServer?: boolean;
  devices: AudioDevices;
  shortcut: TalkShortcut;
  defaultServer: string;
  settingsStore: SettingsStore;
  createSession: (server: string) => VoiceSession;
  requiresInvitation?: (server: string) => boolean;
  // Only Dadis.exe can update itself.
  update?: AppUpdate;
}

export default function App({
  defaultServer,
  pinnedServer = false,
  createAccount,
  createLobby,
  settingsStore,
  createSession,
  requiresInvitation,
  diagnostics,
  devices,
  shortcut,
  update,
}: AppProps) {
  const [settings, setSettings] = useState(() =>
    loadSettings(settingsStore, devices, pinnedServer ? defaultServer : undefined),
  );
  const { server, room, accent, audio } = settings;
  const { account, state: accountState } = useAccount(createAccount, server);
  // The server decides on the name of an account. Otherwise it is only a local setting.
  const name = accountState ? accountState.name : settings.name;
  const { lobby, state: lobbyState } = useLobby(createLobby, server);
  useEffect(() => {
    if (account) return;
    if (pinnedServer || lobbyState?.phase === "online") settingsStore.saveName(name);
  }, [account, lobbyState?.phase, name, settingsStore, pinnedServer]);

  const lobbyLost = lobbyState?.phase === "offline" && !!lobbyState.error;
  useEffect(() => {
    // The lobby refuses a computer that was signed out elsewhere, but cannot tell the reason.
    if (lobbyLost) account?.check();
  }, [account, lobbyLost]);

  const updateState = useUpdate(update);
  const needsInvitation = requiresInvitation?.(server) ?? false;
  const { mode, talkKey } = audio;
  const pushToTalk = mode === "ptt";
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

  async function changeSettings(change: SettingsChange) {
    const moving = change.server !== server;
    if (moving && (pinnedServer || (lobby && lobby.getSnapshot().phase !== "offline"))) return false;
    if (account && change.nickname !== undefined && change.nickname !== name) {
      const problem = await account.rename(change.nickname);
      if (problem) return accountMessages[problem];
    }
    // The server stays the same during a call, and the call must accept the new audio first.
    const inCall = session.getSnapshot().phase !== "disconnected";
    if (inCall && !(await applyAudioSettings(session, audio, change.audio))) return false;
    if (moving && !inCall) {
      settingsStore.saveServer(change.server);
      setSession(createSession(change.server));
    }
    settingsStore.saveAccent(change.accent);
    settingsStore.saveAudio(change.audio);
    // Except from the open mic to voice activation, a new mode starts with the microphone off.
    const nextMode = change.audio.mode;
    if (mode !== nextMode && (nextMode === "ptt" || mode !== "open")) setStartMic(false);
    setSettings((current) => ({
      ...current,
      audio: change.audio,
      name: change.nickname ?? current.name,
      accent: change.accent,
      server: inCall ? server : change.server,
    }));
    return true;
  }

  function edit(fields: { name: string } | { room: string }) {
    session.clearError();
    setSettings({ ...settings, ...fields });
  }

  async function join(target: string, user: string, micEnabled: boolean, invitation?: string) {
    const { inputId, outputId } = audio;
    const joined = await session.join(target, user, {
      ...(invitation && { invitation }),
      micEnabled: !pushToTalk && micEnabled,
      voiceThresholdDb: voiceThreshold(audio),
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

  const signedIn = accountState?.phase === "signed-in" && !accountState.fresh;
  const hasName = account ? signedIn : pinnedServer || lobbyState?.phase === "online";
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

  // The lobby connects only when it is shown, so an update at the start interrupts nothing.
  if (updateState?.starting) return <UpdateScreen state={updateState} accent={accent} />;

  return (
    <div className="app" data-accent={accent}>
      <header>
        <div className="brand">
          <img src="/dadis.svg" alt="" />
          Dadis
        </div>
        <SettingsDialog
          server={server}
          defaultServer={defaultServer}
          pinnedServer={pinnedServer}
          nickname={hasName ? name : undefined}
          account={signedIn ? account : undefined}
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
      {update && updateState && (
        <UpdateBanner
          state={updateState}
          inCall={phase !== "disconnected"}
          onInstall={() => update.install()}
        />
      )}
      <main>
        {account && accountState && !signedIn ? (
          <AccountEntry
            key={server}
            account={account}
            state={accountState}
            initialName={isGuestName(settings.name) ? "" : settings.name}
            pinnedServer={pinnedServer}
          />
        ) : lobby && lobbyState ? (
          <LobbyView
            autoConnect={pinnedServer || !!account}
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
