import { AudioLines, Headphones, Mic, Square, Volume2 } from "lucide-react";
import type { AudioDevice, AudioDevices, TalkKey } from "./AudioDevices";
import type { AudioSettings } from "./SettingsStore";
import { useAudioPreview } from "./useAudioPreview";

interface AudioPanelProps {
  value: AudioSettings;
  devices: AudioDevices;
  globalKey: boolean;
  micOn: boolean;
  onChange: (next: AudioSettings) => void;
}

function Options({ items, value }: { items: AudioDevice[]; value: string }) {
  return (
    <>
      <option value="">По умолчанию</option>
      {value && !items.some((item) => item.id === value) && (
        <option value={value}>Сохранённое устройство недоступно</option>
      )}
      {items.map(({ id, label }, index) => (
        <option value={id} key={id}>
          {label || `Устройство ${index + 1}`}
        </option>
      ))}
    </>
  );
}

function LevelMeter({ level, active }: { level: number; active: boolean }) {
  const db = Math.round(20 * Math.log10(Math.max(0.001, level)));
  const percent = Math.min(100, ((db + 60) * 100) / 60);
  return (
    <div className="mic-level">
      <div
        role="meter"
        aria-label="Уровень микрофона"
        aria-valuenow={db}
        aria-valuemin={-60}
        aria-valuemax={0}
      >
        <div style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }} />
      </div>
      <span>{active ? `${db === -60 ? "≤−60" : db} дБ` : "Уровень"}</span>
    </div>
  );
}

export function AudioPanel({ value, devices, globalKey, micOn, onChange }: AudioPanelProps) {
  const { list, active, level, toggle, stop, problem } = useAudioPreview(devices);
  const { inputId, outputId, pushToTalk, talkKey } = value;
  const testing = active === "input";
  const playing = active === "output";
  return (
    <section className="audio-panel" aria-label="Звук">
      <div>
        <label htmlFor="input-device">
          <Mic size={16} />
          Микрофон
        </label>
        <div className="device-row">
          <select
            id="input-device"
            value={inputId}
            onChange={(e) => {
              stop();
              onChange({ ...value, inputId: e.target.value });
            }}
          >
            <Options items={list.inputs} value={inputId} />
          </select>
          <button
            id="test-input"
            type="button"
            aria-pressed={testing}
            aria-label={testing ? "Остановить проверку микрофона" : "Проверить микрофон"}
            onClick={() => toggle("input", inputId)}
          >
            {testing ? <Square size={13} fill="currentColor" /> : <AudioLines size={17} />}
            {testing ? "Стоп" : "Проверить"}
          </button>
        </div>
        <LevelMeter level={level} active={testing} />
        {micOn ? (
          <p className="audio-note">Микрофон в звонке включён. Друзья вас слышат.</p>
        ) : testing ? (
          <p className="audio-note">Проверка без передачи голоса в комнату.</p>
        ) : (
          !list.inputs.length &&
          !problem && (
            <p className="audio-note">
              Чтобы увидеть устройства, разрешите доступ при проверке микрофона.
            </p>
          )
        )}
      </div>
      <div>
        <label htmlFor="output-device">
          <Headphones size={16} />
          Наушники и динамики
        </label>
        <div className="device-row">
          <select
            id="output-device"
            disabled={!devices.supportsOutput}
            value={outputId}
            onChange={(e) => {
              stop();
              onChange({ ...value, outputId: e.target.value });
            }}
          >
            <Options items={list.outputs} value={outputId} />
          </select>
          <button
            type="button"
            id="test-output"
            aria-pressed={playing}
            aria-label="Проверить звук"
            onClick={() => toggle("output", outputId)}
          >
            <Volume2 size={17} />
            {playing ? "Сигнал…" : "Проверить"}
          </button>
        </div>
        {!devices.supportsOutput && <p className="audio-note">Выберите выход в настройках системы.</p>}
      </div>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      <fieldset>
        <legend>Режим микрофона</legend>
        <div className="mic-modes">
          <button
            type="button"
            id="mode-open"
            aria-pressed={!pushToTalk}
            onClick={() => onChange({ ...value, pushToTalk: false })}
          >
            Открытый микрофон
          </button>
          <button
            type="button"
            id="mode-ptt"
            aria-pressed={pushToTalk}
            onClick={() => onChange({ ...value, pushToTalk: true })}
          >
            Нажми и говори
          </button>
        </div>
        {pushToTalk && (
          <div className="talk-options">
            <label htmlFor="talk-key">Клавиша</label>
            <select
              id="talk-key"
              value={talkKey}
              onChange={(e) => onChange({ ...value, talkKey: e.target.value as TalkKey })}
            >
              {["F8", "F9", "F10"].map((key) => (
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
    </section>
  );
}
