import { useState } from "react";
import { Headphones, KeyRound, LoaderCircle, Mic, MicOff, Pencil, UserRound } from "lucide-react";
import { trimJoinValue } from "../../shared/validation";
import { Avatar } from "../../shared/Avatar";
import night from "../../shared/art/night.svg";
import { RoomScene } from "./RoomScene";

interface JoinFormProps {
  name: string;
  room: string;
  requiresInvitation: boolean;
  joining: boolean;
  leaving: boolean;
  voiceMode?: boolean;
  talkKey?: string;
  micOn: boolean;
  onMic: () => void;
  onNameChange: (value: string) => void;
  onRoomChange: (value: string) => void;
  onInvitationChange: () => void;
  onJoin: (invitation?: string) => void;
  onCancel: () => void;
}

export function JoinForm({
  name,
  room,
  requiresInvitation,
  joining,
  leaving,
  micOn,
  talkKey,
  voiceMode,
  onMic,
  onNameChange,
  onRoomChange,
  onInvitationChange,
  onJoin,
  onCancel,
}: JoinFormProps) {
  const [invitation, setInvitation] = useState("");
  const code = requiresInvitation ? trimJoinValue(invitation) : undefined;
  const pending = joining || leaving;
  const canJoin = !pending && (!requiresInvitation || !!code);
  const displayName = trimJoinValue(name);
  const title = trimJoinValue(room);
  const micLabel = micOn ? "Выключить микрофон перед входом" : "Включить микрофон перед входом";
  return (
    <form
      id="join-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canJoin) onJoin(code);
      }}
    >
      <RoomScene
        title={title || "Новая комната"}
        subtitle={
          <>
            <Headphones size={16} /> {voiceMode ? "Голосовая активация" : "Голосовая комната"}
          </>
        }
        controls={
          <>
            {!pending && talkKey && (
              <span className="talk-preview" title={`Удерживайте ${talkKey}, чтобы говорить`}>
                <MicOff size={17} />
                {talkKey}
              </span>
            )}
            {!pending && !talkKey && (
              <button
                id="join-mic"
                type="button"
                className={micOn ? "round" : "round off"}
                aria-pressed={micOn}
                aria-label={micLabel}
                title={micLabel}
                onClick={onMic}
              >
                {micOn ? <Mic /> : <MicOff />}
              </button>
            )}
            <button type="submit" className="primary" disabled={!canJoin}>
              {pending ? (
                <>
                  <LoaderCircle className="spinner" size={19} />
                  {joining ? "Подключаемся…" : "Выходим…"}
                </>
              ) : (
                <>
                  <Headphones size={20} />
                  Присоединиться
                </>
              )}
            </button>
            {joining && (
              <button type="button" id="cancel-join" onClick={onCancel}>
                Отмена
              </button>
            )}
          </>
        }
      >
        <div className="players">
          <div className="player">
            <Avatar name={displayName} />
            <span className="name-tag" title={displayName}>
              {!micOn && <MicOff size={14} />}
              <span>{displayName || "Вы"}</span>
            </span>
          </div>
        </div>
      </RoomScene>
      <div className="section-title">
        <h2>Вход в комнату</h2>
        <span>Введите то же название, что и друзья</span>
      </div>
      <div className="info-cards">
        <label className="info-card">
          <span className="user-icon">
            <UserRound size={23} />
          </span>
          <span className="card-copy">
            <span>Ваше имя</span>
            <input
              id="name"
              required
              placeholder="Как вас называть?"
              autoComplete="off"
              disabled={pending}
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
            />
          </span>
          <Pencil size={16} />
        </label>
        <label className="info-card">
          <img src={night} alt="" />
          <span className="card-copy">
            <span>Комната</span>
            <input
              id="room"
              required
              placeholder="Название комнаты"
              autoComplete="off"
              disabled={pending}
              value={room}
              onChange={(e) => {
                if (trimJoinValue(e.target.value) !== title) setInvitation("");
                onRoomChange(e.target.value);
              }}
            />
          </span>
          <Pencil size={16} />
        </label>
        {requiresInvitation && (
          <label className="info-card">
            <span className="user-icon">
              <KeyRound size={23} />
            </span>
            <span className="card-copy">
              <span>Код приглашения</span>
              <input
                id="invitation"
                type="password"
                required
                placeholder="Вставьте код"
                autoComplete="off"
                disabled={pending}
                value={invitation}
                onChange={(e) => {
                  setInvitation(e.target.value);
                  onInvitationChange();
                }}
              />
            </span>
            <Pencil size={16} />
          </label>
        )}
      </div>
    </form>
  );
}
