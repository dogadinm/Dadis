import { useState } from "react";
import { Eye, EyeOff, LogOut, RefreshCw } from "lucide-react";
import { CopyButton } from "../../shared/CopyButton";
import type { Account } from "./Account";
import { accountMessages } from "./accountMessages";

type Question = "replace" | "leave";

const questions: Record<Question, { text: string; answer: string }> = {
  replace: {
    text: "Старый ключ перестанет работать, а другие ваши компьютеры выйдут из аккаунта.",
    answer: "Заменить",
  },
  leave: {
    text: "Чтобы вернуться в этот аккаунт, понадобится ключ. Вы его сохранили?",
    answer: "Выйти",
  },
};

interface AccountKeyProps {
  account: Account;
  // Leaving the account would end the call without a warning.
  inCall: boolean;
  onSignOut: () => void;
}

// The part of the settings that lets the user in on another computer.
export function AccountKey({ account, inCall, onSignOut }: AccountKeyProps) {
  const [visible, setVisible] = useState(false);
  const [question, setQuestion] = useState<Question>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = account.key() ?? "";

  async function confirm() {
    if (question === "leave") {
      onSignOut();
      return account.signOut();
    }
    setBusy(true);
    const problem = await account.replaceKey();
    setBusy(false);
    setQuestion(undefined);
    setVisible(!problem);
    setError(problem ? accountMessages[problem] : "");
  }

  return (
    <div className="account-setting">
      <h3>Ключ для входа</h3>
      <output className="account-key">{visible ? key : key.replace(/[^-]/g, "•")}</output>
      {question ? (
        <>
          <p className="help">{questions[question].text}</p>
          <div className="account-actions">
            <button type="button" className="secondary" disabled={busy} onClick={confirm}>
              {questions[question].answer}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setQuestion(undefined)}
            >
              Отмена
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="help">Введите его в Dadis на другом компьютере. Никому не показывайте.</p>
          <div className="account-actions">
            <button type="button" className="secondary" onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={16} /> : <Eye size={16} />}
              {visible ? "Скрыть" : "Показать"}
            </button>
            <CopyButton key={key} text={key} label="Скопировать" />
            <button type="button" className="secondary" onClick={() => setQuestion("replace")}>
              <RefreshCw size={16} />
              Заменить
            </button>
            <button
              type="button"
              className="secondary"
              disabled={inCall}
              title={inCall ? "Сначала выйдите из звонка" : undefined}
              onClick={() => setQuestion("leave")}
            >
              <LogOut size={16} />
              Выйти
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
