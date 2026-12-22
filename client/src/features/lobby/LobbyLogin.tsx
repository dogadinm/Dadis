import { useState } from "react";
import { ArrowRight, KeyRound, LoaderCircle, UserRound } from "lucide-react";
import { Avatar } from "../../shared/Avatar";
import { Landscape } from "../../shared/art/Landscape";
import { trimJoinValue } from "../../shared/validation";

interface LobbyLoginProps {
  name: string;
  busy: boolean;
  onNameChange: (value: string) => void;
  onEnter: (name: string, code: string) => void;
  onCancel: () => void;
  onEdit: () => void;
  error?: string;
}

export function LobbyLogin({
  name,
  busy,
  onNameChange,
  onEnter,
  onCancel,
  onEdit,
  error,
}: LobbyLoginProps) {
  const [code, setCode] = useState("");
  const user = trimJoinValue(name);
  return (
    <section className="lobby-login" aria-labelledby="entry-heading">
      <div className="scene entry-art">
        <Landscape />
        <div className="player">
          <Avatar name={user} />
          <span className="name-tag">
            <span>{user || "Вы"}</span>
          </span>
        </div>
      </div>
      <form
        id="lobby-login"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && user && code.trim()) onEnter(user, code.trim());
        }}
      >
        <h1 id="entry-heading">Вход в лобби</h1>
        <p>Микрофон включается только в голосовой группе.</p>
        <label>
          <span>
            <UserRound size={16} />
            Ваше имя
          </span>
          <input
            className="field"
            id="name"
            disabled={busy}
            value={name}
            required
            autoComplete="off"
            placeholder="Как вас называть?"
            onChange={(event) => {
              onEdit();
              onNameChange(event.target.value);
            }}
          />
        </label>
        <label>
          <span>
            <KeyRound size={16} />
            Код лобби
          </span>
          <input
            className="field"
            id="lobby-code"
            type="password"
            autoComplete="off"
            spellCheck={false}
            required
            disabled={busy}
            value={code}
            placeholder="Вставьте общий код"
            onChange={(event) => {
              onEdit();
              setCode(event.target.value);
            }}
          />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {busy ? (
          <button className="primary" type="button" onClick={onCancel}>
            <LoaderCircle className="spinner" size={18} />
            Отменить вход
          </button>
        ) : (
          <button type="submit" className="primary" disabled={!user || !code.trim()}>
            Войти в лобби
            <ArrowRight size={18} />
          </button>
        )}
      </form>
    </section>
  );
}
