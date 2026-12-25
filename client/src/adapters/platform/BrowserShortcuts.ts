import type { ShortcutKey, Shortcuts } from "../../features/voice/Shortcuts";
import { claimPageKey } from "./pageKey";

// A page sees the keys only while it is active, so it also releases them when it is left.
export class BrowserShortcuts implements Shortcuts {
  readonly global = false;

  listen(key: ShortcutKey, onHold: (held: boolean) => void) {
    let held = false;
    function hold(next: boolean) {
      // Windows repeats a held key.
      if (next === held) return;
      held = next;
      onHold(held);
    }
    const release = () => hold(false);
    const free = claimPageKey(key, hold);
    window.addEventListener("blur", release);
    window.addEventListener("pagehide", release);
    document.addEventListener("visibilitychange", release);
    return () => {
      free();
      window.removeEventListener("blur", release);
      window.removeEventListener("pagehide", release);
      document.removeEventListener("visibilitychange", release);
      release();
    };
  }
}
