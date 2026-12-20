import { HeadphoneOff, Headphones, Mic, MicOff, PhoneOff } from "lucide-react";

interface CallControlsProps {
  disabled: boolean;
  micOn: boolean;
  deafened: boolean;
  playbackBlocked: boolean;
  onMic: () => void;
  onAudio: () => void;
  onRetryPlayback: () => void;
  onLeave: () => void;
}

export function CallControls({
  disabled,
  micOn,
  deafened,
  playbackBlocked,
  onMic,
  onAudio,
  onRetryPlayback,
  onLeave,
}: CallControlsProps) {
  return (
    <>
      {playbackBlocked && (
        <div className="playback-warning" role="status">
          <span>Воспроизведение звука приостановлено.</span>
          <button type="button" disabled={disabled} onClick={onRetryPlayback}>
            Запустить звук
          </button>
        </div>
      )}
      <div className="controls">
        <button
          id="mic-btn"
          disabled={disabled}
          className={micOn ? "" : "off"}
          aria-pressed={micOn}
          aria-label="Микрофон"
          title={micOn ? "Выключить микрофон" : "Включить микрофон"}
          onClick={onMic}
        >
          {micOn ? <Mic /> : <MicOff />}
          <span>Микрофон</span>
        </button>
        <button
          id="deaf-btn"
          disabled={disabled}
          className={deafened ? "off" : ""}
          aria-pressed={!deafened}
          aria-label="Звук"
          title={deafened ? "Включить звук" : "Выключить звук"}
          onClick={onAudio}
        >
          {deafened ? <HeadphoneOff /> : <Headphones />}
          <span>Звук</span>
        </button>
        <button id="leave-btn" onClick={onLeave}>
          <PhoneOff />
          Выйти
        </button>
      </div>
    </>
  );
}
