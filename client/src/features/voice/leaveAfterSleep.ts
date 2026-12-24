import type { VoiceSession } from "../../voice";

const checkMs = 30_000;
const sleepMs = 5 * 60_000;

// A lost call comes back by itself, but not after the computer has slept: nobody expects to be
// heard by friends just because the laptop was opened again. Timers stand still during sleep, so
// it shows as a long gap between two checks.
export function leaveAfterSleep(session: VoiceSession) {
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - last > sleepMs) void session.leave();
    last = now;
  }, checkMs);
}
