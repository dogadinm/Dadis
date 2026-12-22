import { useRef, useState, type FormEvent } from "react";
import { Activity, AudioLines, SlidersHorizontal, Settings, X } from "lucide-react";
import { normalizeServerUrl, ServerUrlError, type ServerUrlErrorKind } from "../../shared/serverUrl";
import type { Diagnostics } from "../diagnostics/Diagnostics";
import { DiagnosticsPanel } from "../diagnostics/DiagnosticsPanel";
import type { AudioDevices } from "./AudioDevices";
import { AudioPanel } from "./AudioPanel";
import { defaultAudio, type AudioSettings, type Accent } from "./SettingsStore";

interface ServerSettingsProps {
  server: string;
  defaultServer: string;
  fixedServer?: boolean;
  nickname?: string;
  inCall?: boolean;
  accent: Accent;
  locked: boolean;
  audio: AudioSettings;
  devices: AudioDevices;
  diagnostics?: Diagnostics;
  globalKey: boolean;
  micOn: boolean;
  disabled: boolean;
  onSave: (value: string, accent: Accent, audio: AudioSettings, nickname?: string) => Promise<boolean>;
}

const colors = { lilac: "Сирень", mint: "Мята", sky: "Небо" } as const;

const addressErrors: Record<ServerUrlErrorKind, string> = {
  invalidAddress: "Укажите полный адрес сервера, например https://voice.example.org",
  unsupportedProtocol: "Для удалённого сервера нужен адрес с https://",
  notOrigin: "Укажите только адрес сервера и порт без пути и параметров.",
};

export function ServerSettings({
  server,
  defaultServer,
  fixedServer,
  nickname,
  inCall,
  accent,
  locked,
  audio,
  devices,
  diagnostics,
  globalKey,
  micOn,
  disabled,
  onSave,
}: ServerSettingsProps) {
  const modal = useRef<HTMLDialogElement>(null);
  const [address, setAddress] = useState(server);
  const [user, setUser] = useState(nickname ?? "");
  const [color, setColor] = useState(accent);
  const [error, setError] = useState("");

  const [draft, setDraft] = useState(audio);
  const [tab, setTab] = useState<"general" | "audio" | "diagnostics">("general");
  const sound = tab === "audio";
  const [saving, setSaving] = useState(false);
  const [previewId, setPreviewId] = useState(0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || disabled) return;
    setSaving(true);
    // End local capture before the call changes devices.
    if (sound) setPreviewId((id) => id + 1);
    try {
      const normalized = locked ? server : normalizeServerUrl(address);
      const nextName = nickname === undefined ? undefined : user.trim();
      if (
        nextName !== undefined &&
        (!nextName || Array.from(nextName).length > 32 || /\p{Cc}/u.test(nextName))
      ) {
        setTab("general");
        setError("Введите никнейм длиной от 1 до 32 символов.");
        return;
      }
      if (await onSave(normalized, color, draft, nextName)) {
        modal.current?.close();
      } else {
        setError("Не удалось применить настройки звука. Проверьте устройства и подключение к комнате.");
      }
    } catch (reason) {
      if (reason instanceof ServerUrlError) setTab("general");
      setError(
        reason instanceof ServerUrlError
          ? addressErrors[reason.kind]
          : "Не удалось сохранить настройки.",
      );
    } finally {
      setSaving(false);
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
          setTab("general");
          setDraft(audio);
          setAddress(server);
          setUser(nickname ?? "");
          setColor(accent);
          setError("");
          modal.current?.showModal();
        }}
      >
        <span>{fixedServer ? "Настройки" : server.replace(/^https?:\/\//, "")}</span>
        <Settings size={19} />
      </button>
      <dialog
        className="settings-dialog"
        ref={modal}
        aria-labelledby="server-title"
        onClose={() => setTab("general")}
        onCancel={(event) => {
          if (saving) event.preventDefault();
        }}
      >
        <form onSubmit={submit} inert={saving}>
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
          <div className="settings-tabs" role="group" aria-label="Раздел настроек">
            <button type="button" aria-pressed={tab === "general"} onClick={() => setTab("general")}>
              <SlidersHorizontal size={16} />
              Основные
            </button>
            <button type="button" id="audio-tab" aria-pressed={sound} onClick={() => setTab("audio")}>
              <AudioLines size={17} />
              Звук
            </button>
            {diagnostics && (
              <button
                type="button"
                id="diagnostics-tab"
                aria-pressed={tab === "diagnostics"}
                onClick={() => setTab("diagnostics")}
              >
                <Activity size={16} />
                Диагностика
              </button>
            )}
          </div>
          {tab === "diagnostics" && diagnostics ? (
            <DiagnosticsPanel diagnostics={diagnostics} />
          ) : sound ? (
            <AudioPanel
              key={previewId}
              devices={devices}
              value={draft}
              globalKey={globalKey}
              micOn={micOn}
              onChange={(next) => {
                setError("");
                setDraft(next);
              }}
            />
          ) : (
            <>
              {nickname !== undefined && (
                <div className="nickname-setting">
                  <label htmlFor="nickname">Никнейм</label>
                  <input
                    id="nickname"
                    autoComplete="off"
                    className="field"
                    placeholder="Как вас называть?"
                    value={user}
                    onChange={(event) => {
                      setError("");
                      setUser(event.target.value);
                    }}
                  />
                  {inCall && (
                    <p className="help">Друзья увидят новый ник при следующем входе в группу.</p>
                  )}
                </div>
              )}
              {!fixedServer && (
                <>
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
                  {locked && <p className="help">Для смены адреса выйдите из звонка и лобби.</p>}
                </>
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
            </>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="dialog-footer">
            {tab !== "diagnostics" && (
              <button
                type="button"
                className="reset"
                onClick={() => {
                  if (sound) {
                    setDraft(defaultAudio);
                    setPreviewId((id) => id + 1);
                  } else {
                    if (!locked) setAddress(defaultServer);
                    setColor("lilac");
                  }
                  setError("");
                }}
              >
                По умолчанию
              </button>
            )}
            <button type="submit" className="primary" disabled={saving || disabled}>
              {saving ? "Сохраняем…" : "Сохранить"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
