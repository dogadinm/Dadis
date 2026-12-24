import { invoke } from "@tauri-apps/api/core";
import type { VoiceSession } from "../../voice";

// Dadis.exe cannot see the call, but must not save memory during one.
export function reportCall(session: VoiceSession) {
  let inCall: boolean | undefined;
  const report = () => {
    const next = session.getSnapshot().phase !== "disconnected";
    if (next === inCall) return;
    inCall = next;
    void invoke("set_in_call", { inCall });
  };
  session.subscribe(report);
  report();
}
