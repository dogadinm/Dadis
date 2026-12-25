import { Channel, invoke } from "@tauri-apps/api/core";
import type { ShortcutKey, Shortcuts } from "../../features/voice/Shortcuts";
import { claimPageKey } from "./pageKey";

// Dadis.exe watches the keys itself, because the page does not see them behind a game.
export class DesktopShortcuts implements Shortcuts {
  readonly global = true;

  listen(key: ShortcutKey, onHold: (held: boolean) => void) {
    let active = true;
    let held = false;
    const free = claimPageKey(key);
    const events = new Channel<boolean>((next) => {
      if (!active || next === held) return;
      held = next;
      onHold(held);
    });
    const started = invoke("listen_key", { key, events });
    return () => {
      if (!active) return;
      active = false;
      free();
      // In this order even if it stops at once. A reload of the page also stops every key.
      void started.then(() => invoke("stop_key", { id: events.id }));
      if (held) onHold(false);
    };
  }
}
