import { useEffect } from "react";
import { isMicEnabled, type VoiceSession } from "../../voice";
import type { CallSound } from "./CallSounds";
import type { ShortcutKey, Shortcuts } from "./Shortcuts";

// Switches the microphone with a key. The user may not see Dadis behind a game, so a sound tells
// the result. It follows the actual state, even if the microphone could not be switched.
export function useMuteKey(
  session: VoiceSession,
  shortcuts: Shortcuts,
  key: ShortcutKey | undefined,
  play: (sound: CallSound) => void,
) {
  useEffect(() => {
    if (!key) return;
    // The call ignores a switch while it is busy with the previous one, so quick presses wait.
    let last = Promise.resolve();
    async function toggle() {
      await session.setMicEnabled(!isMicEnabled(session.getSnapshot().call));
      const { call } = session.getSnapshot();
      if (call) play(isMicEnabled(call) ? "unmuted" : "muted");
    }
    return shortcuts.listen(key, (held) => {
      if (held) last = last.then(toggle);
    });
  }, [session, shortcuts, key, play]);
}
