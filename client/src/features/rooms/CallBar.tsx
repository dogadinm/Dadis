import { CallControls } from "../voice/components/CallControls";
import { isMicEnabled } from "../../voice";
import type { CallPanelProps } from "./CallPanel";

// The current call in one line, while a chat covers its panel.
export function CallBar({
  call,
  talk,
  busy,
  reconnecting,
  onMic,
  onAudio,
  onRetryPlayback,
  onLeave,
}: Omit<CallPanelProps, "onVolumeChange">) {
  const micOn = isMicEnabled(call);
  return (
    <div id="call-bar" role="group" aria-label="Текущий звонок">
      <div className="card-copy">
        <span role="status" className={reconnecting ? "reconnecting" : undefined}>
          {reconnecting ? "Переподключение…" : "Вы в звонке"}
        </span>
        <strong title={call.room}>{call.room}</strong>
      </div>
      {call.playbackBlocked && (
        <button
          type="button"
          className="call-bar-sound"
          disabled={busy || reconnecting}
          onClick={onRetryPlayback}
        >
          Запустить звук
        </button>
      )}
      <div className="controls">
        <CallControls
          talk={talk}
          busy={busy}
          reconnecting={reconnecting}
          micOn={micOn}
          deafened={call.deafened}
          onMic={() => onMic(!micOn)}
          onAudio={() => onAudio(!call.deafened)}
          onLeave={onLeave}
        />
      </div>
    </div>
  );
}
