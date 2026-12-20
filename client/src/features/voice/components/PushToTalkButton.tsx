import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import type { TalkKey, TalkShortcut } from "../../settings/AudioDevices";

export interface TalkBinding {
  keyCode: TalkKey;
  shortcut: TalkShortcut;
  onHold: (held: boolean) => void;
}

type Props = TalkBinding & { disabled: boolean; micOn: boolean };
type Source = "shortcut" | "button" | number;

export function PushToTalkButton({ keyCode, shortcut, onHold, disabled, micOn }: Props) {
  const owner = useRef<Source | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const hold = useCallback(
    (source: Source, held: boolean) => {
      if (held) {
        if (disabled || owner.current !== null || document.querySelector("dialog[open]")) return;
        owner.current = source;
      } else {
        if (owner.current !== source) return;
        owner.current = null;
      }
      onHold(held);
    },
    [onHold, disabled],
  );

  useEffect(() => {
    if (disabled) return;
    function release() {
      if (owner.current !== null) hold(owner.current, false);
    }
    function onFocus() {
      if (document.querySelector("dialog[open]")) release();
    }
    function blur() {
      if (!shortcut.global || owner.current !== "shortcut") release();
    }
    const stop = shortcut.listen(
      keyCode,
      (held) => hold("shortcut", held),
      () => setUnavailable(true),
    );
    document.addEventListener("focusin", onFocus);
    window.addEventListener("blur", blur);
    window.addEventListener("pagehide", release);
    return () => {
      stop();
      release();
      document.removeEventListener("focusin", onFocus);
      window.removeEventListener("blur", blur);
      window.removeEventListener("pagehide", release);
    };
  }, [disabled, shortcut, keyCode, hold]);

  return (
    <button
      id="mic-btn"
      type="button"
      className="talk-button"
      disabled={disabled}
      aria-label="Нажми и говори"
      aria-pressed={micOn}
      title={
        unavailable
          ? `Клавиша ${keyCode} недоступна. Удерживайте кнопку мышью или выберите другую клавишу.`
          : `Удерживайте ${keyCode} или эту кнопку, чтобы говорить`
      }
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        hold(event.pointerId, true);
      }}
      onPointerUp={(event) => hold(event.pointerId, false)}
      onLostPointerCapture={(event) => hold(event.pointerId, false)}
      onPointerCancel={(event) => hold(event.pointerId, false)}
      onKeyDown={(event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        if (!event.repeat) hold("button", true);
      }}
      onKeyUp={(event) => {
        if (event.key === " " || event.key === "Enter") hold("button", false);
      }}
      onBlur={() => hold("button", false)}
    >
      {micOn ? <Mic size={19} /> : <MicOff size={19} />}
      {unavailable ? (
        <span role="alert">{keyCode} занят</span>
      ) : (
        <>
          <span>Говорить</span>
          <kbd>{keyCode}</kbd>
        </>
      )}
    </button>
  );
}
