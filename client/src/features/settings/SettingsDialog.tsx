import { useRef, useState, type FormEvent } from "react";
import { Activity, AudioLines, SlidersHorizontal, Settings } from "lucide-react";
import { DialogHeading } from "../../shared/DialogHeading";
import { isValidNickname, NAME_LIMIT } from "../../shared/validation";
import type { Account } from "../account/Account";
import { AccountKey } from "../account/AccountKey";
import type { Diagnostics } from "../diagnostics/Diagnostics";
import { DiagnosticsPanel } from "../diagnostics/DiagnosticsPanel";
import type { AudioDevices } from "./AudioDevices";
import { AudioPanel } from "./AudioPanel";
import { GeneralPanel } from "./GeneralPanel";
import { defaultAudio, type AudioSettings, type Accent } from "./SettingsStore";

export interface SettingsChange {
  accent: Accent;
  audio: AudioSettings;
  // Absent while the nickname cannot be changed here.
  nickname?: string;
}

interface SettingsDialogProps {
  nickname?: string;
  inCall?: boolean;
  accent: Accent;
  audio: AudioSettings;
  devices: AudioDevices;
  diagnostics?: Diagnostics;
  globalKey: boolean;
  micOn: boolean;
  disabled: boolean;
  // Only after signing in.
  account?: Account;
  // Returns true, or a message when it can explain the failure better than this dialog.
  onSave: (change: SettingsChange) => Promise<boolean | string>;
}

// Holds the drafts of every tab, because a tab loses its own state when another one opens.
export function SettingsDialog({
  nickname,
  inCall,
  accent,
  audio,
  devices,
  diagnostics,
  globalKey,
  micOn,
  disabled,
  account,
  onSave,
}: SettingsDialogProps) {
  const modal = useRef<HTMLDialogElement>(null);
  const [user, setUser] = useState(nickname ?? "");
  const [color, setColor] = useState(accent);
  const [error, setError] = useState("");

  const [draft, setDraft] = useState(audio);
  const [tab, setTab] = useState<"general" | "audio" | "diagnostics">("general");
  const sound = tab === "audio";
  const [saving, setSaving] = useState(false);
  const [previewId, setPreviewId] = useState(0);
  // Hides a key that was shown when the dialog was open the last time.
  const [openings, setOpenings] = useState(0);

  function open() {
    setOpenings((count) => count + 1);
    setTab("general");
    setDraft(audio);
    setUser(nickname ?? "");
    setColor(accent);
    setError("");
    modal.current?.showModal();
  }

  function reset() {
    if (sound) {
      setDraft(defaultAudio);
      setPreviewId((id) => id + 1);
    } else {
      setColor("lilac");
    }
    setError("");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || disabled) return;
    setSaving(true);
    // End local capture before the call changes devices.
    if (sound) setPreviewId((id) => id + 1);
    try {
      const change = {
        accent: color,
        audio: draft,
        nickname: nickname === undefined ? undefined : user.trim(),
      };
      if (change.nickname !== undefined && !isValidNickname(change.nickname)) {
        setTab("general");
        setError(`Введите никнейм длиной от 1 до ${NAME_LIMIT} символов.`);
        return;
      }
      const result = await onSave(change);
      if (result === true) {
        modal.current?.close();
      } else {
        setError(
          result ||
            "Не удалось применить настройки звука. Проверьте устройства и подключение к комнате.",
        );
      }
    } catch {
      setError("Не удалось сохранить настройки.");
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
        onClick={open}
      >
        <span>Настройки</span>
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
          <DialogHeading id="server-title" title="Настройки" onClose={() => modal.current?.close()} />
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
            <GeneralPanel
              nickname={nickname === undefined ? undefined : user}
              accent={color}
              inCall={inCall}
              account={
                account && (
                  <AccountKey
                    key={openings}
                    account={account}
                    inCall={!!inCall}
                    onSignOut={() => modal.current?.close()}
                  />
                )
              }
              onNicknameChange={(value) => {
                setError("");
                setUser(value);
              }}
              onAccentChange={setColor}
            />
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="dialog-footer">
            {tab !== "diagnostics" && (
              <button type="button" className="reset" onClick={reset}>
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
