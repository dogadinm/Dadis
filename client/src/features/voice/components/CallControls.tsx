import { HeadphoneOff, Headphones, Mic, MicOff, PhoneOff } from "lucide-react";

import { PushToTalkButton, type TalkBinding } from "./PushToTalkButton";

interface CallControlsProps {
  talk?: TalkBinding;
  disabled: boolean;
  micOn: boolean;
  deafened: boolean;
  onMic: () => void;
  onAudio: () => void;
  onLeave: () => void;
}

export function CallControls({
  talk,
  disabled,
  micOn,
  deafened,
  onMic,
  onAudio,
  onLeave,
}: CallControlsProps) {
  return (
    <>
      {talk ? (
        <PushToTalkButton
          key={disabled || deafened ? "disabled" : talk.keyCode}
          {...talk}
          disabled={disabled || deafened}
          micOn={micOn}
        />
      ) : (
        <button
          id="mic-btn"
          disabled={disabled}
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
        disabled={disabled}
        className={deafened ? "round off" : "round"}
        aria-pressed={!deafened}
        aria-label="Звук"
        title={deafened ? "Включить звук" : "Выключить звук"}
        onClick={onAudio}
      >
        {deafened ? <HeadphoneOff /> : <Headphones />}
      </button>
      <button id="leave-btn" onClick={onLeave}>
        <PhoneOff size={19} />
        Выйти
      </button>
    </>
  );
}
