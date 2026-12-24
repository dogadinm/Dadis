import { UsersRound } from "lucide-react";
import { RoomScene } from "./RoomScene";
import type { TalkBinding } from "../voice/components/PushToTalkButton";
import { CallControls } from "../voice/components/CallControls";
import { ParticipantList } from "../voice/components/ParticipantList";
import { Avatar } from "../../shared/Avatar";
import { isMicEnabled, type VoiceCall } from "../../voice";

export interface CallPanelProps {
  talk?: TalkBinding;
  call: VoiceCall;
  busy: boolean;
  reconnecting: boolean;
  onMic: (enabled: boolean) => void;
  onAudio: (deafened: boolean) => void;
  onVolumeChange: (id: string, value: number) => void;
  onRetryPlayback: () => void;
  onLeave: () => void;
}

export function CallPanel({
  call,
  talk,
  busy,
  reconnecting,
  onMic,
  onAudio,
  onVolumeChange,
  onRetryPlayback,
  onLeave,
}: CallPanelProps) {
  const micOn = isMicEnabled(call);
  const activation = call.voiceActive !== undefined && micOn && !reconnecting;
  return (
    <div id="call-panel">
      <RoomScene
        title={call.room}
        subtitle={
          <>
            <UsersRound size={16} /> {call.members.length} в комнате
          </>
        }
        status={
          <span role="status" className={reconnecting ? "connected reconnecting" : "connected"}>
            {reconnecting ? "Переподключение…" : "На связи"}
          </span>
        }
        controls={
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
        }
      >
        <ParticipantList members={call.members} onVolumeChange={onVolumeChange} />
      </RoomScene>
      {call.playbackBlocked && (
        <div className="playback-warning" role="status">
          <span>Воспроизведение звука приостановлено.</span>
          <button type="button" disabled={busy || reconnecting} onClick={onRetryPlayback}>
            Запустить звук
          </button>
        </div>
      )}
      <div className="info-cards">
        <div className="info-card">
          <Avatar name={call.name} />
          <div className="card-copy">
            {activation ? (
              <span id="voice-activity" data-active={call.voiceActive}>
                {call.voiceActive ? "Передаём голос" : "Ждём голос"}
              </span>
            ) : (
              <span>
                {call.deafened
                  ? "Звук выключен"
                  : micOn
                    ? "Микрофон включён"
                    : talk
                      ? "Нажми и говори"
                      : "Микрофон выключен"}
              </span>
            )}
            <strong title={call.name}>{call.name}</strong>
          </div>
        </div>
      </div>
    </div>
  );
}
