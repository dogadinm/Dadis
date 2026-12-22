import type { TalkKey, TalkShortcut } from "../../features/voice/TalkShortcut";

export class BrowserTalkShortcut implements TalkShortcut {
  readonly global = false;

  listen(key: TalkKey, onHold: (held: boolean) => void) {
    let pressed = false;
    function release() {
      if (!pressed) return;
      pressed = false;
      onHold(false);
    }
    function down(event: KeyboardEvent) {
      if (event.code !== key || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (
        event.target instanceof Element &&
        event.target.closest("input,textarea,select,[contenteditable]")
      )
        return;
      if (document.hidden || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      if (event.repeat || pressed) return;
      pressed = true;
      onHold(true);
    }
    function up(event: KeyboardEvent) {
      if (event.code === key) release();
    }
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", release);
    window.addEventListener("pagehide", release);
    document.addEventListener("visibilitychange", release);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
      window.removeEventListener("pagehide", release);
      document.removeEventListener("visibilitychange", release);
      release();
    };
  }
}
