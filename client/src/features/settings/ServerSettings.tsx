import { useRef, useState, type FormEvent } from "react";
import { ChevronDown, Server, X } from "lucide-react";
import { normalizeServerUrl, ServerUrlError, type ServerUrlErrorKind } from "../../shared/serverUrl";

interface ServerSettingsProps {
  server: string;
  defaultServer: string;
  onSave: (value: string) => void;
}

const addressErrors: Record<ServerUrlErrorKind, string> = {
  invalidAddress: "Укажите полный адрес сервера, например https://voice.example.org",
  unsupportedProtocol: "Для удалённого сервера нужен адрес с https://",
  notOrigin: "Укажите только адрес сервера и порт без пути и параметров.",
};

export function ServerSettings({ server, defaultServer, onSave }: ServerSettingsProps) {
  const modal = useRef<HTMLDialogElement>(null);
  const [address, setAddress] = useState(server);
  const [error, setError] = useState("");

  function submit(e: FormEvent) {
    e.preventDefault();
    try {
      onSave(normalizeServerUrl(address));
      modal.current?.close();
    } catch (reason) {
      setError(
        reason instanceof ServerUrlError ? addressErrors[reason.kind] : "Не удалось сохранить адрес.",
      );
    }
  }

  return (
    <>
      <button
        className="server-toggle"
        type="button"
        aria-haspopup="dialog"
        title="Настроить сервер"
        onClick={() => {
          setAddress(server);
          setError("");
          modal.current?.showModal();
        }}
      >
        <Server size={15} />
        <span>{server.replace(/^https?:\/\//, "")}</span>
        <ChevronDown size={15} />
      </button>
      <dialog ref={modal} aria-labelledby="server-title">
        <form onSubmit={submit}>
          <div className="dialog-heading">
            <h2 id="server-title">Сервер Dadis</h2>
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
            autoComplete="off"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              setError("");
            }}
          />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="dialog-footer">
            <button
              type="button"
              className="reset"
              onClick={() => {
                setAddress(defaultServer);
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
