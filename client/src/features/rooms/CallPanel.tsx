import { UsersRound } from "lucide-react";
import { RoomScene } from "./RoomScene";
import { RoomSwitcher } from "./RoomSwitcher";
import type { TalkBinding } from "../voice/components/PushToTalkButton";
import { CallControls } from "../voice/components/CallControls";
import { ParticipantList } from "../voice/components/ParticipantList";
import { Avatar } from "../../shared/Avatar";
import { isMicEnabled, type VoiceCall } from "../../voice";

interface CallPanelProps {
  talk?: TalkBinding;
  call: VoiceCall;
  requiresInvitation: boolean;
  busy: boolean;
  reconnecting: boolean;
  onMic: (enabled: boolean) => void;
  onAudio: (deafened: boolean) => void;
  onVolumeChange: (id: string, value: number) => void;
  onRetryPlayback: () => void;
  onSwitch?: (target: string, invitation?: string) => void;
  onLeave: () => void;
}

export function CallPanel({
  call,
  requiresInvitation,
  talk,
  busy,
  reconnecting,
  onMic,
  onAudio,
  onVolumeChange,
  onRetryPlayback,
  onSwitch,
  onLeave,
}: CallPanelProps) {
  const micOn = isMicEnabled(call);
  const disabled = busy || reconnecting;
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
            disabled={disabled}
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
          <button type="button" disabled={disabled} onClick={onRetryPlayback}>
            Запустить звук
          </button>
        </div>
      )}
      <div className="section-title">
        <h2>Ваш звонок</h2>
        {call.members.length > 1 && <span>Нажмите на аватар друга, чтобы изменить громкость</span>}
      </div>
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
        {onSwitch && (
          <RoomSwitcher
            room={call.room}
            disabled={disabled}
            requiresInvitation={requiresInvitation}
            onSwitch={onSwitch}
          />
        )}
      </div>
    </div>
  );
}
