import { AudioLines, Headphones, Mic, Square, Volume2 } from "lucide-react";
import { MIN_THRESHOLD_DB, MAX_THRESHOLD_DB } from "../../shared/activation";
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

function meterPercent(db: number) {
  return ((db - MIN_THRESHOLD_DB) * 100) / -MIN_THRESHOLD_DB;
}

interface LevelMeterProps {
  level: number;
  active: boolean;
  thresholdDb?: number;
}

function LevelMeter({ level, active, thresholdDb }: LevelMeterProps) {
  const measuredDb = 20 * Math.log10(level);
  const db = Math.max(MIN_THRESHOLD_DB, Math.min(0, Math.round(measuredDb)));
  const reading = db === MIN_THRESHOLD_DB ? `≤${MIN_THRESHOLD_DB} дБ` : `${db} дБ`;
  const above = thresholdDb !== undefined && measuredDb >= thresholdDb;
  const comparison = above ? "выше порога" : "ниже порога";
  return (
    <div className="mic-level">
      <div
        role="meter"
        aria-label="Уровень микрофона"
        aria-valuenow={db}
        aria-valuetext={active && thresholdDb !== undefined ? `${reading}, ${comparison}` : undefined}
        aria-valuemin={MIN_THRESHOLD_DB}
        aria-valuemax={0}
      >
        <div className="meter-scale">
          <div className="meter-fill" style={{ clipPath: `inset(0 ${100 - meterPercent(db)}% 0 0)` }} />
        </div>
        {thresholdDb !== undefined && (
          <div className="meter-marker" style={{ left: `${meterPercent(thresholdDb)}%` }} />
        )}
      </div>
      <span className={above ? "above-threshold" : undefined}>{active ? reading : "Уровень"}</span>
    </div>
  );
}

const modes = [
  { mode: "open", label: "Открытый" },
  { mode: "voice", label: "По голосу" },
  { mode: "ptt", label: "Нажми и говори" },
] as const;

export function AudioPanel({ value, devices, globalKey, micOn, onChange }: AudioPanelProps) {
  const { list, active, level, toggle, stop, problem } = useAudioPreview(devices);
  const { inputId, outputId, mode, thresholdDb, talkKey } = value;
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
        <LevelMeter
          level={level}
          active={testing}
          thresholdDb={mode === "voice" ? thresholdDb : undefined}
        />
        {micOn ? (
          <p className="audio-note">Микрофон включён. Друзья могут вас слышать.</p>
        ) : testing ? (
          <p className="audio-note">Проверка без передачи голоса в комнату.</p>
        ) : (
          !list.inputs.length &&
          !problem && <p className="audio-note">Проверьте микрофон, чтобы увидеть устройства.</p>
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
