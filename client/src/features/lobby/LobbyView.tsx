import { useEffect, useRef, type ReactNode } from "react";
import type { VoiceSession, VoiceSessionState } from "../../voice";
import { GroupSidebar } from "./GroupSidebar";
import type { Lobby, LobbySnapshot } from "./Lobby";
import { lobbyMessages } from "./lobbyMessages";
import { LobbyScene } from "./LobbyScene";
import { useGroupCall } from "./useGroupCall";

interface LobbyViewProps {
  lobby: Lobby;
  state: LobbySnapshot;
  session: VoiceSession;
  voice: VoiceSessionState;
  name: string;
  startMic: boolean;
  onStartMic: (enabled: boolean) => void;
  talkKey?: string;
  onJoin: (id: string, mic: boolean, token: string) => Promise<void>;
  // The panel of the current call. Without one the lobby itself is shown.
  children: ReactNode;
}

export function LobbyView({
  lobby,
  state,
  session,
  voice,
  name,
  startMic,
  onStartMic,
  talkKey,
  onJoin,
  children,
}: LobbyViewProps) {
  const { active, pending, target, enter, home } = useGroupCall({
    lobby,
    state,
    session,
    voice,
    startMic,
    onStartMic,
    onJoin,
  });
  const online = state.phase === "online";
  const error = state.error ? lobbyMessages[state.error] : undefined;
  const initialName = useRef(name);

  useEffect(() => {
    lobby.connect(initialName.current);
    return () => lobby.disconnect();
  }, [lobby]);

  return (
    <div className="lobby-layout">
      <GroupSidebar
        groups={state.groups}
        name={name}
        active={active}
        offline={!online}
        switching={pending || voice.busy}
        onSelect={enter}
        onHome={home}
        onCreate={lobby.create}
        onDelete={lobby.remove}
      />
      <div className="lobby-content">
        {children ?? (
          <LobbyScene
            title={pending && target ? target.name : "Лобби"}
            name={name}
            state={state}
            pending={pending}
            startMic={startMic}
            onStartMic={onStartMic}
            talkKey={talkKey}
            onCancel={home}
            onRetry={() => lobby.connect(name)}
          />
        )}
        {state.phase === "reconnecting" && children && (
          <p role="status" className="help">
            Восстанавливаем соединение с лобби…
          </p>
        )}
        {online && error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
