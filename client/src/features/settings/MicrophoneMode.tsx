import { MAX_THRESHOLD_DB, MIN_THRESHOLD_DB } from "../../shared/activation";
import { keyName, shortcutKeys, type ShortcutKey } from "../voice/Shortcuts";
import type { AudioSettings } from "./SettingsStore";

interface MicrophoneModeProps {
  value: AudioSettings;
  globalKey: boolean;
  onChange: (next: AudioSettings) => void;
}

const modes = [
  { mode: "open", label: "Открытый" },
  { mode: "voice", label: "По голосу" },
  { mode: "ptt", label: "Нажми и говори" },
] as const;

function KeyOptions() {
  return shortcutKeys.map((key) => (
    <option key={key} value={key}>
      {keyName(key)}
    </option>
  ));
}

export function MicrophoneMode({ value, globalKey, onChange }: MicrophoneModeProps) {
  const { mode, thresholdDb, talkKey, muteKey } = value;
  const pushToTalk = mode === "ptt";
  return (
    <fieldset>
      <legend>Режим микрофона</legend>
      <div className="mic-modes">
        {modes.map((item) => (
          <button
            type="button"
            key={item.mode}
            id={`mode-${item.mode}`}
            aria-pressed={mode === item.mode}
            onClick={() => onChange({ ...value, mode: item.mode })}
          >
            {item.label}
          </button>
        ))}
      </div>
      {mode === "voice" && (
        <>
          <div className="voice-threshold">
            <label htmlFor="voice-threshold">Порог активации</label>
            <input
              type="range"
              id="voice-threshold"
              min={MIN_THRESHOLD_DB}
              max={MAX_THRESHOLD_DB}
              step={1}
              value={thresholdDb}
              aria-describedby="threshold-help"
              aria-valuetext={`${thresholdDb} дБ`}
              onChange={(e) => onChange({ ...value, thresholdDb: e.target.valueAsNumber })}
            />
            <output htmlFor="voice-threshold">{thresholdDb} дБ</output>
          </div>
          <p className="audio-note" id="threshold-help">
            Звук выше метки запускает передачу. Сдвиньте порог влево, чтобы повысить чувствительность.
          </p>
        </>
      )}
      <div className="mic-key">
        {pushToTalk ? (
          <>
            <label htmlFor="talk-key">Клавиша</label>
            <select
              id="talk-key"
              value={talkKey}
              onChange={(e) => onChange({ ...value, talkKey: e.target.value as ShortcutKey })}
            >
              <KeyOptions />
            </select>
          </>
        ) : (
          <>
            <label htmlFor="mute-key">Клавиша</label>
            <select
              id="mute-key"
              value={muteKey ?? ""}
              onChange={(e) =>
                onChange({ ...value, muteKey: (e.target.value as ShortcutKey) || undefined })
              }
            >
              <option value="">Нет</option>
              <KeyOptions />
            </select>
          </>
        )}
        <p>
          {pushToTalk ? "Удерживайте её, чтобы говорить." : "Включает и выключает микрофон в звонке."}{" "}
          {globalKey ? "Работает и поверх игры." : "Работает в открытой вкладке Dadis."}
        </p>
      </div>
    </fieldset>
  );
}
