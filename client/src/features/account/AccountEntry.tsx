import { useState } from "react";
import { ArrowRight, KeyRound, LoaderCircle, UserRound } from "lucide-react";
import { CopyButton } from "../../shared/CopyButton";
import { EntryCard } from "../../shared/EntryCard";
import { trimJoinValue } from "../../shared/validation";
import type { Account, AccountSnapshot } from "./Account";
import { accountMessages } from "./accountMessages";

interface AccountEntryProps {
  account: Account;
  state: AccountSnapshot;
  initialName: string;
  // Dadis.exe for friends contains the lobby code. Other builds ask for it.
  pinnedServer: boolean;
}

// Everything between the start of the application and the lobby.
export function AccountEntry({ account, state, initialName, pinnedServer }: AccountEntryProps) {
  const [name, setName] = useState(initialName);
  const [key, setKey] = useState("");
  const [code, setCode] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const user = trimJoinValue(name);
  const busy = state.phase === "signing-in";
  const ready = !!(hasKey ? key : user).trim() && (pinnedServer || !!code.trim());
  const edit = (change: () => void) => {
    account.clearError();
    change();
  };

  if (state.phase === "loading") return null;
  if (state.fresh) return <NewKey account={account} state={state} />;

  return (
    <EntryCard
      id="account-entry"
      name={hasKey ? "" : user}
      title={hasKey ? "Вход по ключу" : "Добро пожаловать"}
      hint={
        hasKey
          ? "Ключ есть в настройках Dadis на другом вашем компьютере. Если его нет, попросите новый у владельца сервера."
          : "Введите имя, его увидят друзья."
      }
      onSubmit={() => {
        if (busy || !ready) return;
        if (hasKey) account.signIn(key, code);
        else account.create(user, code);
      }}
    >
      {hasKey ? (
        <label>
          <span>
            <KeyRound size={16} />
            Ваш ключ
          </span>
          <input
            className="field"
            id="account-key"
            autoComplete="off"
            spellCheck={false}
            required
            disabled={busy}
            value={key}
            placeholder="DADIS-XXXX-XXXX-XXXX-XXXX-XXXX"
            onChange={(event) => edit(() => setKey(event.target.value))}
          />
        </label>
      ) : (
        <label>
          <span>
            <UserRound size={16} />
            Ваше имя
          </span>
          <input
            className="field"
            id="account-name"
            autoComplete="off"
            required
            disabled={busy}
            value={name}
            placeholder="Как вас называть?"
            onChange={(event) => edit(() => setName(event.target.value))}
          />
        </label>
      )}
      {!pinnedServer && (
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
            onChange={(event) => edit(() => setCode(event.target.value))}
          />
        </label>
      )}
      {state.error && (
        <p role="alert" className="error">
          {accountMessages[state.error]}
        </p>
      )}
      <button type="submit" className="primary" disabled={busy || !ready}>
        {busy ? "Входим…" : "Войти"}
        {busy ? <LoaderCircle className="spinner" size={18} /> : <ArrowRight size={18} />}
      </button>
      <button
        type="button"
        id="account-switch"
        className="secondary"
        disabled={busy}
        onClick={() => edit(() => setHasKey(!hasKey))}
      >
        {hasKey ? "Я здесь впервые" : "Уже были в Dadis? Войти по ключу"}
      </button>
    </EntryCard>
  );
}

function NewKey({ account, state }: Pick<AccountEntryProps, "account" | "state">) {
  const key = account.key() ?? "";
  return (
    <EntryCard
      id="new-key"
      name={state.name}
      title="Сохраните ключ"
      hint="Он понадобится на другом компьютере и после переустановки Windows. На этом компьютере Dadis войдёт сам."
      onSubmit={account.confirmKey}
    >
      <output className="account-key">{key}</output>
      <CopyButton text={key} label="Скопировать ключ" />
      <p className="help">Кто знает ключ, тот войдёт в ваш аккаунт. Ключ всегда есть в настройках.</p>
      {state.error && (
        <p role="alert" className="error">
          {accountMessages[state.error]}
        </p>
      )}
      <button type="submit" className="primary">
        Продолжить
        <ArrowRight size={18} />
      </button>
    </EntryCard>
  );
}
