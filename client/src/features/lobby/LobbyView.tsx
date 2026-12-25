import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { VoiceSession, VoiceSessionState } from "../../voice";
import type { Chat } from "../chat/Chat";
import { ChatPanel } from "../chat/ChatPanel";
import { CallPanel, type CurrentCall } from "../rooms/CallPanel";
import { GroupSidebar } from "./GroupSidebar";
import type { Group, Lobby, LobbySnapshot } from "./Lobby";
import { lobbyMessages } from "./lobbyMessages";
import { LobbyScene } from "./LobbyScene";
import { OwnPanel } from "./OwnPanel";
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
  // Whether a group opens together with its chat. The user decides it by opening or closing a chat.
  chatOpen: boolean;
  onChatOpen: (open: boolean) => void;
  // Without a call the lobby itself is shown.
  call?: CurrentCall;
  // The button that opens the settings.
  settings: ReactNode;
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
  chatOpen,
  onChatOpen,
  call,
  settings,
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
  const talking = new Set(state.calls.flatMap((call) => call.people.map((person) => person.id)));
  const people = state.online.filter((person) => !talking.has(person.id));

  useEffect(() => {
    lobby.connect(initialName.current);
    return () => lobby.disconnect();
  }, [lobby]);

  useEffect(() => chat.close, [chat]);

  const chatDeleted = online && !!chatState.group && !chatGroup;
  useEffect(() => {
    if (chatDeleted) chat.close();
  }, [chat, chatDeleted]);

  // The chat follows the user into the group.
  function select(group: Group) {
    if (chatOpen) chat.open(group.id);
    else chat.close();
    void enter(group);
  }

  function showChat(id: string) {
    chat.open(id);
    onChatOpen(true);
  }

  function hideChat() {
    chat.close();
    onChatOpen(false);
  }

  return (
    <div className="lobby-layout">
      <div className="lobby-side">
        <GroupSidebar
          groups={state.groups}
          calls={state.calls}
          people={people}
          active={active}
          chat={chatGroup?.id}
          offline={!online}
          switching={pending || voice.busy}
          onSelect={select}
          onChat={(group) => (chatState.group === group.id ? hideChat() : showChat(group.id))}
          onHome={() => {
            // The lobby has no chat. The next group still opens with its own.
            chat.close();
            home();
          }}
          onCreate={lobby.create}
          onDelete={lobby.remove}
        />
        <OwnPanel
          name={name}
          offline={!online}
          pending={pending}
          call={call}
          startMic={startMic}
          onStartMic={onStartMic}
          talkKey={talkKey}
          settings={settings}
        />
      </div>
      <div className="lobby-content">
        <div className="lobby-panes">
          {call ? (
            <CallPanel {...call} onChat={chatGroup || !active ? undefined : () => showChat(active)} />
          ) : (
            <LobbyScene
              opening={pending ? target?.name : undefined}
              name={name}
              people={people}
              state={state}
              pending={pending}
              onCancel={home}
              onRetry={() => lobby.connect(name)}
            />
          )}
          {chatGroup && (
            <ChatPanel
              key={chatGroup.id}
              chat={chat}
              state={chatState}
              group={chatGroup}
              name={name}
              drafts={drafts}
              onClose={hideChat}
            />
          )}
        </div>
        {state.phase === "reconnecting" && (call || chatGroup) && (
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
