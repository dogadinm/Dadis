import { Channel, invoke } from "@tauri-apps/api/core";
import type { TalkKey, TalkShortcut } from "../../features/voice/TalkShortcut";

export class DesktopTalkShortcut implements TalkShortcut {
  readonly global = true;
  private pending = Promise.resolve();

  listen(key: TalkKey, onHold: (held: boolean) => void, onError: () => void): () => void {
    let active = true;
    let held = false;
    let events: Channel<boolean | null> | undefined;

    function fail() {
      if (!active) return;
      active = false;
      onHold(false);
      onError();
    }

    // Serialize IPC across key changes and skip listeners cancelled before startup.
    this.pending = this.pending
      .then(async () => {
        if (!active) return;
        events = new Channel<boolean | null>((value) => {
          if (!active) return;
          if (value === null) return fail();
          held = value;
          onHold(held);
        });
        await invoke("listen_talk_key", { key, events });
      })
      .catch(fail);

    return () => {
      if (!active) return;
      active = false;
      const id = events?.id;
      if (id !== undefined) {
        this.pending = this.pending
          .then(() => invoke<void>("stop_talk_key", { id }))
          .catch(() => {
            // Reload or window destruction also drops the native registration.
          });
      }
      if (held) onHold(false);
    };
  }
}
