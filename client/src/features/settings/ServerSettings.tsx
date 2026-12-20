import { useRef, useState, type FormEvent } from "react";
import { Settings, X } from "lucide-react";
import { normalizeServerUrl, ServerUrlError, type ServerUrlErrorKind } from "../../shared/serverUrl";
import type { Accent } from "./SettingsStore";

interface ServerSettingsProps {
  server: string;
  defaultServer: string;
  accent: Accent;
  locked: boolean;
  onSave: (value: string, accent: Accent) => void;
}

const colors = { lilac: "Сирень", mint: "Мята", sky: "Небо" } as const;

const addressErrors: Record<ServerUrlErrorKind, string> = {
  invalidAddress: "Укажите полный адрес сервера, например https://voice.example.org",
  unsupportedProtocol: "Для удалённого сервера нужен адрес с https://",
  notOrigin: "Укажите только адрес сервера и порт без пути и параметров.",
};

export function ServerSettings({ server, defaultServer, accent, locked, onSave }: ServerSettingsProps) {
  const modal = useRef<HTMLDialogElement>(null);
  const [address, setAddress] = useState(server);
  const [color, setColor] = useState(accent);
  const [error, setError] = useState("");

  function submit(e: FormEvent) {
    e.preventDefault();
    try {
      onSave(locked ? server : normalizeServerUrl(address), color);
      modal.current?.close();
    } catch (reason) {
      setError(
        reason instanceof ServerUrlError
          ? addressErrors[reason.kind]
          : "Не удалось сохранить настройки.",
      );
    }
  }

  return (
    <>
      <button
        className="server-toggle"
        type="button"
        aria-haspopup="dialog"
        title="Настройки"
        aria-label="Настройки"
        onClick={() => {
          setAddress(server);
          setColor(accent);
          setError("");
          modal.current?.showModal();
        }}
      >
        <span>{server.replace(/^https?:\/\//, "")}</span>
        <Settings size={19} />
      </button>
      <dialog ref={modal} aria-labelledby="server-title">
        <form onSubmit={submit}>
          <div className="dialog-heading">
            <h2 id="server-title">Настройки</h2>
            <button
              type="button"
              className="close"
              aria-label="Закрыть"
              onClick={() => modal.current?.close()}
            >
              <X size={20} />
            </button>
          </div>
          <label htmlFor="server-url">Адрес сервера</label>
          <input
            id="server-url"
            className="field"
            inputMode="url"
            required
            spellCheck={false}
            disabled={locked}
            autoComplete="off"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              setError("");
            }}
          />
          {locked && <p className="help">Адрес можно изменить после выхода из звонка.</p>}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <fieldset>
            <legend>Цвет интерфейса</legend>
            <div className="swatches">
              {(Object.keys(colors) as Accent[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={key === color}
                  data-accent={key}
                  onClick={() => setColor(key)}
                >
                  {colors[key]}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="dialog-footer">
            <button
              type="button"
              className="reset"
              onClick={() => {
                if (!locked) setAddress(defaultServer);
                setColor("lilac");
                setError("");
              }}
            >
              По умолчанию
            </button>
            <button type="submit" className="primary">
              Сохранить
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
