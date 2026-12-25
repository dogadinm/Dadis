import { HeadphoneOff, Headphones, Mic, MicOff, PhoneOff } from "lucide-react";

import { PushToTalkButton, type TalkBinding } from "./PushToTalkButton";

interface CallControlsProps {
  talk?: TalkBinding;
  busy: boolean;
  reconnecting: boolean;
  micOn: boolean;
  deafened: boolean;
  onMic: () => void;
  onAudio: () => void;
  onLeave: () => void;
}

export function CallControls({
  talk,
  busy,
  reconnecting,
  micOn,
  deafened,
  onMic,
  onAudio,
  onLeave,
}: CallControlsProps) {
  // Talking needs the connection. The switches do not: they decide how the call comes back.
  const cannotTalk = busy || reconnecting || deafened;
  return (
    <>
      {talk ? (
        <PushToTalkButton
          key={cannotTalk ? "disabled" : talk.talkKey}
          {...talk}
          disabled={cannotTalk}
          micOn={micOn}
        />
      ) : (
        <button
          id="mic-btn"
          disabled={busy}
          className={micOn ? "round" : "round off"}
          aria-pressed={micOn}
          aria-label="Микрофон"
          title={micOn ? "Выключить микрофон" : "Включить микрофон"}
          onClick={onMic}
        >
          {micOn ? <Mic /> : <MicOff />}
        </button>
      )}
      <button
        id="deaf-btn"
        disabled={busy}
        className={deafened ? "round off" : "round"}
        aria-pressed={!deafened}
        aria-label="Звук"
        title={deafened ? "Включить звук" : "Выключить звук"}
        onClick={onAudio}
      >
        {deafened ? <HeadphoneOff /> : <Headphones />}
      </button>
      <button id="leave-btn" aria-label="Выйти" title="Выйти из звонка" onClick={onLeave}>
        <PhoneOff size={18} />
        <span>Выйти</span>
      </button>
    </>
  );
}
