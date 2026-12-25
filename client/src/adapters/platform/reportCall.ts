import { invoke } from "@tauri-apps/api/core";
import { isMicEnabled, type VoiceSession } from "../../voice";

// Dadis.exe cannot see the call. It shows the microphone in the tray and saves no memory meanwhile.
export function reportCall(session: VoiceSession) {
  let reported: string | undefined;
  const report = () => {
    const { phase, call: current } = session.getSnapshot();
    const call = phase === "disconnected" ? "none" : isMicEnabled(current) ? "open" : "muted";
    if (call === reported) return;
    reported = call;
    void invoke("set_call", { call });
  };
  session.subscribe(report);
  report();
}
