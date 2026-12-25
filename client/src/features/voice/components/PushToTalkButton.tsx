import { useCallback, useEffect, useRef } from "react";
import { Mic, MicOff } from "lucide-react";
import { keyName, type ShortcutKey, type Shortcuts } from "../Shortcuts";

export interface TalkBinding {
  talkKey: ShortcutKey;
  shortcuts: Shortcuts;
  onHold: (held: boolean) => void;
}

type Props = TalkBinding & { disabled: boolean; micOn: boolean };
type Source = "shortcut" | "button" | number;

export function PushToTalkButton({ talkKey, shortcuts, onHold, disabled, micOn }: Props) {
  const owner = useRef<Source | null>(null);
  const hold = useCallback(
    (source: Source, held: boolean) => {
      if (held) {
        if (disabled || owner.current !== null) return;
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
    function blur() {
      if (!shortcuts.global || owner.current !== "shortcut") release();
    }
    const stop = shortcuts.listen(talkKey, (held) => hold("shortcut", held));
    window.addEventListener("blur", blur);
    window.addEventListener("pagehide", release);
    return () => {
      stop();
      release();
      window.removeEventListener("blur", blur);
      window.removeEventListener("pagehide", release);
    };
  }, [disabled, shortcuts, talkKey, hold]);

  return (
    <button
      id="mic-btn"
      type="button"
      className="talk-button"
      disabled={disabled}
      aria-label="Нажми и говори"
      aria-pressed={micOn}
      title={`Удерживайте ${keyName(talkKey)} или эту кнопку, чтобы говорить`}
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
      <span>Говорить</span>
      <kbd>{keyName(talkKey)}</kbd>
    </button>
  );
}
