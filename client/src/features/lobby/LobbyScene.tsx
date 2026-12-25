import { Headphones, LoaderCircle, RotateCw, UsersRound } from "lucide-react";
import { Avatar } from "../../shared/Avatar";
import { RoomScene } from "../rooms/RoomScene";
import type { LobbySnapshot, Profile } from "./Lobby";

interface LobbySceneProps {
  // The group that is being opened.
  opening?: string;
  name: string;
  // Everyone who is in the lobby, with the user.
  people: readonly Profile[];
  state: LobbySnapshot;
  // A group call is being opened or closed.
  pending: boolean;
  onCancel: () => void;
  onRetry: () => void;
}

function instruction({ phase, groups }: LobbySnapshot) {
  if (phase === "reconnecting") return "Восстанавливаем связь…";
  if (phase !== "online") return "Подключаемся…";
  return groups.length ? "Выберите группу для разговора" : "Создайте первую группу кнопкой «+»";
}

// The silent lobby between calls: who is there and the state of the connection.
export function LobbyScene({
  opening,
  name,
  people,
  state,
  pending,
  onCancel,
  onRetry,
}: LobbySceneProps) {
  // Without a login form the user stays here after a failure and can only try again.
  const failed = state.phase === "offline" && state.error;
  // Without a connection, and on the way into a group, only the user is certain.
  const shown = !opening && people.length ? people : [{ id: "", name }];
  const waiting = pending || failed;
  return (
    <div id="lobby-panel" className={waiting ? undefined : "quiet"}>
      <RoomScene
        title={opening ?? (failed ? "Лобби недоступно" : "Лобби")}
        subtitle={
          failed ? (
            "Проверьте соединение и версию приложения"
          ) : opening ? (
            "Входим в группу…"
          ) : state.phase === "online" ? (
            <>
              <UsersRound size={16} /> {shown.length} в лобби
            </>
          ) : (
            "Нет связи"
          )
        }
        controls={
          pending ? (
            <button id="cancel-join" onClick={onCancel}>
              <LoaderCircle size={17} className="spinner" />
              Отмена
            </button>
          ) : failed ? (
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
        <ul className={shown.length > 4 ? "players many" : "players"} aria-label="Люди в лобби">
          {shown.map((person) => (
            <li key={person.id}>
              <div className="player">
                <Avatar name={person.name} />
                <span className="name-tag">
                  <span className="pname" title={person.name}>
                    {person.name}
                  </span>
                  {person.name === name && <span className="self">вы</span>}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </RoomScene>
    </div>
  );
}
