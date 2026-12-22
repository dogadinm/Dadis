import { useEffect, useRef, useState, type ReactNode } from "react";
import { Headphones, LoaderCircle, Mic, MicOff, RotateCw, Keyboard } from "lucide-react";
import { Avatar } from "../../shared/Avatar";
import { isMicEnabled, type VoiceSession, type VoiceSessionState } from "../../voice";
import { RoomScene } from "../rooms/RoomScene";
import { GroupSidebar } from "./GroupSidebar";
import { LobbyLogin } from "./LobbyLogin";
import type { Group, Lobby, LobbySnapshot, LobbyError } from "./Lobby";

const errors: Record<LobbyError, string> = {
  invalid_name: "Введите от 1 до 32 символов без переносов строк.",
  invalid_code: "Проверьте код лобби.",
  duplicate: "Группа с таким названием уже есть.",
  limit: "В лобби уже 32 группы.",
  missing: "Эта группа уже удалена.",
  invalid_message: "Сервер не поддерживает эту версию лобби.",
  rate_limited: "Слишком много запросов. Попробуйте через минуту.",
  server: "Сервер не смог обновить группы. Попробуйте ещё раз.",
  connection: "Не удалось войти. Проверьте адрес сервера и код лобби.",
  timeout: "Сервер долго не отвечает. Попробуйте ещё раз.",
};

interface Props {
  lobby: Lobby;
  state: LobbySnapshot;
  session: VoiceSession;
  voice: VoiceSessionState;
  automatic: boolean;
  name: string;
  onNameChange: (value: string) => void;
  startMic: boolean;
  onStartMic: (enabled: boolean) => void;
  talkKey?: string;
  onJoin: (id: string, mic: boolean, token: string) => Promise<void>;
  children: ReactNode;
}

export function LobbyView({
  lobby,
  state,
  session,
  voice,
  automatic,
  name,
  onNameChange,
  startMic,
  onStartMic,
  talkKey,
  onJoin,
  children,
}: Props) {
  const active = voice.call?.room;
  const [target, setTarget] = useState<Group | null>(null);
  const transition = useRef<symbol | null>(null);
  const pending = voice.phase === "connecting" || voice.phase === "disconnecting";
  const online = state.phase === "online";
  const error = state.error && errors[state.error];
  const initialName = useRef(name);

  useEffect(() => {
    if (automatic) lobby.connect(initialName.current, "");
    return () => {
      transition.current = null;
      lobby.disconnect();
    };
  }, [lobby, automatic]);

  useEffect(() => {
    // A group can disappear while leaving the previous call or requesting a microphone.
    const group = active ?? (pending ? target?.id : undefined);
    if (state.phase === "offline" || (online && group && !state.groups.some((g) => g.id === group))) {
      transition.current = null;
      if (voice.call) onStartMic(isMicEnabled(voice.call));
      if (voice.phase !== "disconnected") void session.leave();
    }
  }, [active, pending, online, session, state, voice.phase, voice.call, onStartMic, target]);

  function home() {
    transition.current = null;
    if (voice.call) onStartMic(isMicEnabled(voice.call));
    void session.leave();
    session.clearError();
  }

  async function enter(group: Group) {
    if (!online || voice.busy || pending || transition.current || active === group.id) return;
    const token = lobby.voiceToken(group.id);
    if (!token) return;
    const request = Symbol();
    transition.current = request;
    setTarget(group);
    const mic = voice.call ? isMicEnabled(voice.call) : startMic;
    try {
      if (voice.call) {
        onStartMic(mic);
        await session.leave();
      }
      if (
        transition.current !== request ||
        lobby.voiceToken(group.id) !== token ||
        session.getSnapshot().phase !== "disconnected"
      )
        return;
      await onJoin(group.id, mic, token);
    } finally {
      if (transition.current === request) transition.current = null;
    }
  }

  if (!automatic && (state.phase === "offline" || state.phase === "connecting")) {
    return (
      <LobbyLogin
        name={name}
        busy={state.phase === "connecting"}
        onNameChange={onNameChange}
        onEnter={(user, code) => {
          onNameChange(user);
          lobby.connect(user, code);
        }}
        onEdit={lobby.clearError}
        onCancel={lobby.disconnect}
        error={error ?? undefined}
      />
    );
  }

  const idleMessage = state.groups.length
    ? "Выберите группу для разговора"
    : "Создайте первую группу кнопкой «+»";
  const waiting = state.phase === "reconnecting" ? "Восстанавливаем связь…" : "Подключаемся…";
  const failed = state.phase === "offline" && state.error;
  const message = failed
    ? state.error === "invalid_code"
      ? "Нужно обновить приложение"
      : "Лобби недоступно"
    : !online
      ? waiting
      : pending
        ? "Подключаемся к группе…"
        : idleMessage;
  return (
    <div className="lobby-layout">
      <GroupSidebar
        groups={state.groups}
        name={name}
        active={active ?? (pending ? target?.id : undefined)}
        offline={!online}
        switching={pending || voice.busy}
        onSelect={enter}
        onHome={home}
        onExit={
          automatic
            ? undefined
            : () => {
                home();
                lobby.disconnect();
              }
        }
        onCreate={lobby.create}
        onDelete={lobby.remove}
      />
      <div className="lobby-content">
        {children ?? (
          <>
            <RoomScene
              title={pending && target ? target.name : "Лобби"}
              subtitle={
                <>
                  <MicOff size={16} />
                  Микрофон выключен
                </>
              }
              controls={
                <>
                  {pending ? (
                    <button id="cancel-join" onClick={home}>
                      <LoaderCircle size={17} className="spinner" />
                      Отмена
                    </button>
                  ) : failed ? (
                    <button className="primary" onClick={() => lobby.connect(name, "")}>
                      <RotateCw size={17} />
                      Повторить вход
                    </button>
                  ) : (
                    <div className="lobby-instruction" role="status">
                      {online ? (
                        <Headphones size={17} />
                      ) : (
                        <LoaderCircle className="spinner" size={17} />
                      )}
                      {message}
                    </div>
                  )}
                </>
              }
            >
              <div className="players">
                <div className="player">
                  <Avatar name={name} />
                  <span className="name-tag">
                    <span>{name}</span>
                  </span>
                </div>
              </div>
            </RoomScene>
            <div className="mic-preference">
              <div>
                <strong>{failed ? message : "При входе в группу"}</strong>
                <p>
                  {failed
                    ? "Проверьте соединение и версию приложения."
                    : talkKey
                      ? `Чтобы говорить, удерживайте ${talkKey}`
                      : startMic
                        ? "Микрофон включится автоматически"
                        : "Микрофон останется выключенным"}
                </p>
              </div>
              {!failed &&
                (talkKey ? (
                  <Keyboard size={22} />
                ) : (
                  <button
                    type="button"
                    id="join-mic"
                    aria-label="Микрофон при входе в группу"
                    disabled={pending}
                    aria-pressed={startMic}
                    onClick={() => onStartMic(!startMic)}
                  >
                    {startMic ? <Mic size={18} /> : <MicOff size={18} />}
                    {startMic ? "Вкл" : "Выкл"}
                  </button>
                ))}
            </div>
          </>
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
