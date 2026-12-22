import { MAX_THRESHOLD_DB, MIN_THRESHOLD_DB } from "../../shared/activation";
import { talkKeys, type TalkKey } from "../voice/TalkShortcut";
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

export function MicrophoneMode({ value, globalKey, onChange }: MicrophoneModeProps) {
  const { mode, thresholdDb, talkKey } = value;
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
      {mode === "ptt" && (
        <div className="talk-options">
          <label htmlFor="talk-key">Клавиша</label>
          <select
            id="talk-key"
            value={talkKey}
            onChange={(e) => onChange({ ...value, talkKey: e.target.value as TalkKey })}
          >
            {talkKeys.map((key) => (
              <option key={key}>{key}</option>
            ))}
          </select>
          <p>
            {globalKey
              ? "Во время звонка клавиша работает и при свёрнутом окне."
              : "Удерживайте клавишу в активной вкладке Dadis."}
          </p>
        </div>
      )}
    </fieldset>
  );
}
