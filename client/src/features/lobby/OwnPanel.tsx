import type { ReactNode } from "react";
import { Keyboard, Mic, MicOff } from "lucide-react";
import { Avatar } from "../../shared/Avatar";
import { isMicEnabled } from "../../voice";
import type { CurrentCall } from "../rooms/CallPanel";
import { CallControls } from "../voice/components/CallControls";

interface OwnPanelProps {
  name: string;
  offline: boolean;
  // A group call is being opened or closed.
  pending: boolean;
  call?: CurrentCall;
  // The microphone choice for the next group.
  startMic: boolean;
  onStartMic: (enabled: boolean) => void;
  talkKey?: string;
  // The button that opens the settings.
  settings: ReactNode;
}

function callStatus({ call, talk, reconnecting }: CurrentCall) {
  if (reconnecting) return "Связь пропала";
  if (call.deafened) return "Звук выключен";
  if (isMicEnabled(call)) return "Микрофон включён";
  return talk ? "Нажми и говори" : "Микрофон выключен";
}

function microphoneHint(startMic: boolean, talkKey?: string) {
  if (talkKey) return `Чтобы говорить, удерживайте ${talkKey}`;
  return startMic ? "Включится при входе в группу" : "Останется выключенным при входе";
}

// The user and their controls. They stay in one place in the lobby, in a call and next to a chat.
export function OwnPanel({
  name,
  offline,
  pending,
  call,
  startMic,
  onStartMic,
  talkKey,
  settings,
}: OwnPanelProps) {
  const micOn = !!call && isMicEnabled(call.call);
  const active = call?.call.voiceActive;
  const lost = call ? call.reconnecting : offline;
  return (
    <section className="own-panel" aria-label="Вы">
      <div className="own-identity">
        <Avatar name={name} />
        <div>
          <strong title={name}>{name}</strong>
          {call && active !== undefined && micOn && !lost ? (
            <span id="voice-activity" data-active={active}>
              {active ? "Передаём голос" : "Ждём голос"}
            </span>
          ) : (
            <span data-lost={lost}>{call ? callStatus(call) : offline ? "Нет связи" : "В лобби"}</span>
          )}
        </div>
        {settings}
      </div>
      <div className="own-controls">
        {call ? (
          <CallControls
            talk={call.talk}
            busy={call.busy}
            reconnecting={call.reconnecting}
            micOn={micOn}
            deafened={call.call.deafened}
            onMic={() => call.onMic(!micOn)}
            onAudio={() => call.onAudio(!call.call.deafened)}
            onLeave={call.onLeave}
          />
        ) : (
          <>
            {talkKey ? (
              <Keyboard size={22} />
            ) : (
              <button
                type="button"
                id="join-mic"
                className={startMic ? "round" : "round off"}
                aria-label="Микрофон при входе в группу"
                title="Микрофон при входе в группу"
                disabled={pending}
                aria-pressed={startMic}
                onClick={() => onStartMic(!startMic)}
              >
                {startMic ? <Mic /> : <MicOff />}
              </button>
            )}
            <p>{microphoneHint(startMic, talkKey)}</p>
          </>
        )}
      </div>
    </section>
  );
}
