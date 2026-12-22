import { AudioLines, Headphones, Mic, Square, Volume2 } from "lucide-react";
import type { AudioDevice, AudioDevices } from "./AudioDevices";
import { LevelMeter } from "./LevelMeter";
import { MicrophoneMode } from "./MicrophoneMode";
import { voiceThreshold, type AudioSettings } from "./SettingsStore";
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

export function AudioPanel({ value, devices, globalKey, micOn, onChange }: AudioPanelProps) {
  const { list, active, level, toggle, stop, problem } = useAudioPreview(devices);
  const { inputId, outputId } = value;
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
        <LevelMeter level={level} active={testing} thresholdDb={voiceThreshold(value)} />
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
      <MicrophoneMode value={value} globalKey={globalKey} onChange={onChange} />
    </section>
  );
}
