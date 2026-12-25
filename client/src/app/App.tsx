import { useCallback, useState, useSyncExternalStore } from "react";
import type { Account } from "../features/account/Account";
import { AccountEntry } from "../features/account/AccountEntry";
import { accountMessages } from "../features/account/accountMessages";
import { useAccount } from "../features/account/useAccount";
import type { Chat } from "../features/chat/Chat";
import type { Diagnostics } from "../features/diagnostics/Diagnostics";
import type { Lobby } from "../features/lobby/Lobby";
import { LobbyView } from "../features/lobby/LobbyView";
import { applyAudioSettings } from "../features/settings/applyAudioSettings";
import type { AudioDevices } from "../features/settings/AudioDevices";
import { SettingsDialog, type SettingsChange } from "../features/settings/SettingsDialog";
import { voiceThreshold, type SettingsStore } from "../features/settings/SettingsStore";
import type { AppUpdate } from "../features/update/AppUpdate";
import { UpdateBanner } from "../features/update/UpdateBanner";
import { UpdateScreen } from "../features/update/UpdateScreen";
import { useUpdate } from "../features/update/useUpdate";
import type { CallSound } from "../features/voice/CallSounds";
import { keyName, type Shortcuts } from "../features/voice/Shortcuts";
import { useMuteKey } from "../features/voice/useMuteKey";
import { useVoiceSession } from "../features/voice/useVoiceSession";
import { isMicEnabled, type VoiceSession } from "../voice";
import { loadSettings } from "./loadSettings";
import { errorMessage } from "./voiceMessages";

interface AppProps {
  account: Account;
  lobby: Lobby;
  chat: Chat;
  session: VoiceSession;
  diagnostics?: Diagnostics;
  devices: AudioDevices;
  shortcuts: Shortcuts;
  playSound: (sound: CallSound) => void;
  settingsStore: SettingsStore;
  // Only Dadis.exe can update itself.
  update?: AppUpdate;
}

export default function App({
  account,
  lobby,
  chat,
  session,
  settingsStore,
  diagnostics,
  devices,
  shortcuts,
  playSound,
  update,
}: AppProps) {
  const [{ accent, audio, chatOpen }, setSettings] = useState(() =>
    loadSettings(settingsStore, devices),
  );
  const accountState = useAccount(account);
  const { name } = accountState;
  const lobbyState = useSyncExternalStore(lobby.subscribe, lobby.getSnapshot);
  const updateState = useUpdate(update);
  const { mode, talkKey, muteKey } = audio;
  const pushToTalk = mode === "ptt";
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
  useMuteKey(session, shortcuts, call && !pushToTalk ? muteKey : undefined, playSound);

  async function changeSettings(change: SettingsChange) {
    if (change.nickname !== undefined && change.nickname !== name) {
      const problem = await account.rename(change.nickname);
      if (problem) return accountMessages[problem];
    }
    // The call must accept the new audio first.
    const inCall = session.getSnapshot().phase !== "disconnected";
    if (inCall && !(await applyAudioSettings(session, audio, change.audio))) return false;
    settingsStore.saveAccent(change.accent);
    settingsStore.saveAudio(change.audio);
    // Except from the open mic to voice activation, a new mode starts with the microphone off.
    const nextMode = change.audio.mode;
    if (mode !== nextMode && (nextMode === "ptt" || mode !== "open")) setStartMic(false);
    setSettings((settings) => ({ ...settings, audio: change.audio, accent: change.accent }));
    return true;
  }

  function changeChatOpen(chatOpen: boolean) {
    settingsStore.saveChatOpen(chatOpen);
    setSettings((settings) => ({ ...settings, chatOpen }));
  }

  async function join(group: string, micEnabled: boolean, accessCode: string) {
    const { inputId, outputId } = audio;
    await session.join(group, name, {
      accessCode,
      micEnabled: !pushToTalk && micEnabled,
      voiceThresholdDb: voiceThreshold(audio),
      devices: inputId || outputId ? { inputId, outputId } : undefined,
    });
  }

  const signedIn = accountState.phase === "signed-in" && !accountState.fresh;
  const groupName = lobbyState.groups.find((group) => group.id === call?.room)?.name;
  const currentCall = call && {
    talk: pushToTalk ? { talkKey, shortcuts, onHold } : undefined,
    call: { ...call, room: groupName ?? "Группа" },
    busy,
    reconnecting: phase !== "connected",
    onMic: (enabled: boolean) => void session.setMicEnabled(enabled),
    onAudio: (deafened: boolean) => void session.setDeafened(deafened),
    onRetryPlayback: () => void session.retryPlayback(),
    onVolumeChange: (id: string, value: number) => session.setUserVolume(id, value),
    onLeave: () => void session.leave(),
  };

  // The lobby connects only when it is shown, so an update at the start interrupts nothing.
  if (updateState?.starting) return <UpdateScreen state={updateState} accent={accent} />;

  const settings = (
    <SettingsDialog
      nickname={signedIn ? name : undefined}
      account={signedIn ? account : undefined}
      inCall={!!call}
      accent={accent}
      audio={audio}
      devices={devices}
      diagnostics={diagnostics}
      globalKey={shortcuts.global}
      micOn={micOn}
      disabled={busy || (phase !== "disconnected" && phase !== "connected")}
      onSave={changeSettings}
    />
  );

  return (
    <div className={signedIn ? "app signed-in" : "app"} data-accent={accent}>
      {!signedIn && (
        <header>
          <div className="brand">
            <img src="/dadis.svg" alt="" />
            Dadis
          </div>
          {settings}
        </header>
      )}
      {update && updateState && (
        <UpdateBanner
          state={updateState}
          inCall={phase !== "disconnected"}
          onInstall={() => update.install()}
        />
      )}
      <main>
        {signedIn ? (
          <LobbyView
            lobby={lobby}
            state={lobbyState}
            chat={chat}
            session={session}
            voice={voice}
            name={name}
            startMic={startMic}
            onStartMic={setStartMic}
            talkKey={pushToTalk ? keyName(talkKey) : undefined}
            onJoin={join}
            chatOpen={chatOpen}
            onChatOpen={changeChatOpen}
            call={currentCall ?? undefined}
            settings={settings}
          />
        ) : (
          <AccountEntry account={account} state={accountState} />
        )}
        {/* While the call comes back by itself, its status already says so. */}
        {error && phase !== "rejoining" && (
          <p role="alert" id="status" className="error">
            {errorMessage(error)}
          </p>
        )}
      </main>
    </div>
  );
}
