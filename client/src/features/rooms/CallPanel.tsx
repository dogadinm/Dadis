import { MessageSquare } from "lucide-react";
import type { VoiceCall } from "../../voice";
import type { TalkBinding } from "../voice/components/PushToTalkButton";
import { ParticipantList } from "../voice/components/ParticipantList";
import { RoomScene } from "./RoomScene";

// The current call with everything the user can do in it.
export interface CurrentCall {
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

interface CallPanelProps extends CurrentCall {
  // Absent while a chat is open next to the call.
  onChat?: () => void;
}

// The people in the call. The controls of the user are in the sidebar.
export function CallPanel({
  call,
  busy,
  reconnecting,
  onVolumeChange,
  onRetryPlayback,
  onChat,
}: CallPanelProps) {
  return (
    <div id="call-panel">
      <RoomScene
        title={call.room}
        subtitle={
          <>
            <span role="status" className={reconnecting ? "connected reconnecting" : "connected"}>
              {reconnecting ? "Переподключение…" : "На связи"}
            </span>
            <span>{call.members.length} в звонке</span>
          </>
        }
        action={
          onChat && (
            <button type="button" className="show-chat" onClick={onChat}>
              <MessageSquare size={18} />
              Чат
            </button>
          )
        }
        controls={
          call.playbackBlocked && (
            <button
              type="button"
              className="primary"
              title="Воспроизведение звука приостановлено"
              disabled={busy || reconnecting}
              onClick={onRetryPlayback}
            >
              Запустить звук
            </button>
          )
        }
      >
        <ParticipantList members={call.members} onVolumeChange={onVolumeChange} />
      </RoomScene>
    </div>
  );
}
