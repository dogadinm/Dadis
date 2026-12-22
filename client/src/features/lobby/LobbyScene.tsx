import { Headphones, Keyboard, LoaderCircle, Mic, MicOff, RotateCw } from "lucide-react";
import { Avatar } from "../../shared/Avatar";
import { RoomScene } from "../rooms/RoomScene";
import type { LobbySnapshot } from "./Lobby";

interface LobbySceneProps {
  title: string;
  name: string;
  state: LobbySnapshot;
  // A group call is being opened or closed.
  pending: boolean;
  startMic: boolean;
  onStartMic: (enabled: boolean) => void;
  talkKey?: string;
  onCancel: () => void;
  onRetry: () => void;
}

function instruction({ phase, groups }: LobbySnapshot) {
  if (phase === "reconnecting") return "Восстанавливаем связь…";
  if (phase !== "online") return "Подключаемся…";
  return groups.length ? "Выберите группу для разговора" : "Создайте первую группу кнопкой «+»";
}

function microphoneHint(startMic: boolean, talkKey?: string) {
  if (talkKey) return `Чтобы говорить, удерживайте ${talkKey}`;
  return startMic ? "Микрофон включится автоматически" : "Микрофон останется выключенным";
}

// The silent lobby between calls: its connection and the microphone choice for the next group.
export function LobbyScene({
  title,
  name,
  state,
  pending,
  startMic,
  onStartMic,
  talkKey,
  onCancel,
  onRetry,
}: LobbySceneProps) {
  // Only the pinned build stays here after a failure. Others return to the login form.
  const failure = state.phase === "offline" ? state.error : null;
  return (
    <>
      <RoomScene
        title={title}
        subtitle={
          <>
            <MicOff size={16} />
            Микрофон выключен
          </>
        }
        controls={
          pending ? (
            <button id="cancel-join" onClick={onCancel}>
              <LoaderCircle size={17} className="spinner" />
              Отмена
            </button>
          ) : failure ? (
            <button className="primary" onClick={onRetry}>
              <RotateCw size={17} />
              Повторить вход
            </button>
          ) : (
            <div className="lobby-instruction" role="status">
              {state.phase === "online" ? (
                <Headphones size={17} />
              ) : (
                <LoaderCircle className="spinner" size={17} />
              )}
              {instruction(state)}
            </div>
          )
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
        {failure ? (
          <div>
            <strong>
              {failure === "invalid_code" ? "Нужно обновить приложение" : "Лобби недоступно"}
            </strong>
            <p>Проверьте соединение и версию приложения.</p>
          </div>
        ) : (
          <>
            <div>
              <strong>При входе в группу</strong>
              <p>{microphoneHint(startMic, talkKey)}</p>
            </div>
            {talkKey ? (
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
            )}
          </>
        )}
      </div>
    </>
  );
}
