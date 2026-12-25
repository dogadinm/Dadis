import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { VoiceSession, VoiceSessionState } from "../../voice";
import type { Chat } from "../chat/Chat";
import { ChatPanel } from "../chat/ChatPanel";
import { GroupSidebar } from "./GroupSidebar";
import type { Group, Lobby, LobbySnapshot } from "./Lobby";
import { lobbyMessages } from "./lobbyMessages";
import { LobbyScene } from "./LobbyScene";
import { useGroupCall } from "./useGroupCall";

interface LobbyViewProps {
  lobby: Lobby;
  state: LobbySnapshot;
  chat: Chat;
  session: VoiceSession;
  voice: VoiceSessionState;
  name: string;
  startMic: boolean;
  onStartMic: (enabled: boolean) => void;
  talkKey?: string;
  onJoin: (id: string, mic: boolean, token: string) => Promise<void>;
  // The controls of the current call, shown under an open chat.
  callBar: ReactNode;
  // The panel of the current call. Without one the lobby itself is shown.
  children: ReactNode;
}

export function LobbyView({
  lobby,
  state,
  chat,
  session,
  voice,
  name,
  startMic,
  onStartMic,
  talkKey,
  onJoin,
  callBar,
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
  const chatState = useSyncExternalStore(chat.subscribe, chat.getSnapshot);
  const chatGroup = state.groups.find((group) => group.id === chatState.group);
  const [drafts] = useState(() => new Map<string, string>());

  useEffect(() => {
    lobby.connect(initialName.current);
    return () => lobby.disconnect();
  }, [lobby]);

  useEffect(() => chat.close, [chat]);

  const chatDeleted = online && !!chatState.group && !chatGroup;
  useEffect(() => {
    if (chatDeleted) chat.close();
  }, [chat, chatDeleted]);

  // Choosing a group or the lobby also leaves the chat that covers them.
  function select(group: Group) {
    chat.close();
    void enter(group);
  }

  function toggleChat(group: Group) {
    if (chatState.group === group.id) chat.close();
    else chat.open(group.id);
  }

  return (
    <div className="lobby-layout">
      <GroupSidebar
        groups={state.groups}
        calls={state.calls}
        online={state.online}
        name={name}
        active={active}
        chat={chatGroup?.id}
        offline={!online}
        switching={pending || voice.busy}
        onSelect={select}
        onChat={toggleChat}
        onHome={() => {
          chat.close();
          home();
        }}
        onCreate={lobby.create}
        onDelete={lobby.remove}
      />
      <div className="lobby-content">
        {chatGroup ? (
          <>
            <ChatPanel
              key={chatGroup.id}
              chat={chat}
              state={chatState}
              group={chatGroup}
              name={name}
              drafts={drafts}
            />
            {callBar}
          </>
        ) : (
          (children ?? (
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
          ))
        )}
        {state.phase === "reconnecting" && (children || chatGroup) && (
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
