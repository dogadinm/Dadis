import { useState } from "react";
import { ArrowRight, KeyRound, LoaderCircle, UserRound } from "lucide-react";
import { EntryCard } from "../../shared/EntryCard";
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
    <EntryCard
      id="lobby-login"
      name={user}
      title="Вход в лобби"
      hint="Микрофон включается только в голосовой группе."
      onSubmit={() => {
        if (!busy && user && code.trim()) onEnter(user, code.trim());
      }}
    >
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
    </EntryCard>
  );
}
