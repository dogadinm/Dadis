import { ArrowRight, Hash, Headphones, LoaderCircle, UserRound } from "lucide-react";

function AudioMark() {
  const bars = [5, 10, 7, 17, 26, 13, 9, 20, 33, 18, 8, 14, 25, 40, 58, 34, 16, 29, 47, 19, 9, 13];
  return (
    <div className="audio-mark" aria-hidden="true">
      <svg viewBox="0 0 360 64" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
        {bars.map((height, i) => (
          <path
            key={i}
            opacity={(i + 2) / 30}
            d={`M${8 + i * 6} ${32 - height / 2}v${height} M${352 - i * 6} ${32 - height / 2}v${height}`}
          />
        ))}
      </svg>
      <div>
        <Headphones size={33} strokeWidth={1.8} />
      </div>
    </div>
  );
}

interface JoinFormProps {
  name: string;
  room: string;
  joining: boolean;
  leaving: boolean;
  onNameChange: (value: string) => void;
  onRoomChange: (value: string) => void;
  onJoin: () => void;
  onCancel: () => void;
}

export function JoinForm({
  name,
  room,
  joining,
  leaving,
  onNameChange,
  onRoomChange,
  onJoin,
  onCancel,
}: JoinFormProps) {
  const pending = joining || leaving;
  return (
    <form
      id="join-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending) onJoin();
      }}
    >
      <AudioMark />
      <h1>Вход в комнату</h1>
      <p className="hint">Для звонка укажите ту же комнату, что и друзья.</p>
      <label htmlFor="name">Ваше имя</label>
      <div className="input-wrap">
        <UserRound size={18} />
        <input
          id="name"
          className="field"
          type="text"
          required
          placeholder="Как вас называть?"
          autoComplete="off"
          disabled={pending}
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
        />
      </div>
      <label htmlFor="room">Комната</label>
      <div className="input-wrap">
        <Hash size={18} />
        <input
          id="room"
          className="field"
          type="text"
          required
          placeholder="Название комнаты"
          autoComplete="off"
          disabled={pending}
          value={room}
          onChange={(e) => onRoomChange(e.target.value)}
        />
      </div>
      <div className="join-actions">
        <button type="submit" className="primary" disabled={pending}>
          {pending ? (
            <>
              <LoaderCircle className="spinner" size={18} />
              {joining ? "Подключаемся…" : "Выходим…"}
            </>
          ) : (
            <>
              Подключиться
              <ArrowRight size={19} />
            </>
          )}
        </button>
        {joining && (
          <button type="button" id="cancel-join" onClick={onCancel}>
            Отмена
          </button>
        )}
      </div>
    </form>
  );
}
