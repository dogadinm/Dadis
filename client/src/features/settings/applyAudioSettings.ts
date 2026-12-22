import { isMicEnabled, type VoiceSession } from "../../voice";
import { voiceThreshold, type AudioSettings } from "./SettingsStore";

// Bring the current call in line with new settings. False means that the call kept the old ones.
export async function applyAudioSettings(
  session: VoiceSession,
  previous: AudioSettings,
  next: AudioSettings,
): Promise<boolean> {
  const { phase, busy, call } = session.getSnapshot();
  if (phase !== "connected" || busy) return false;

  // Switching modes must never leave the old open mic transmitting.
  if (next.mode === "ptt" && previous.mode === "open" && isMicEnabled(call)) {
    await session.setMicEnabled(false);
    const current = session.getSnapshot();
    if (current.phase !== "connected" || isMicEnabled(current.call)) return false;
  }

  const { inputId, outputId } = previous;
  const routeChanged = inputId !== next.inputId || outputId !== next.outputId;
  if (routeChanged) {
    const applied = await session.setDevices({ inputId: next.inputId, outputId: next.outputId });
    if (!applied) return false;
  }

  const threshold = voiceThreshold(next);
  if (threshold === voiceThreshold(previous)) return true;
  if (await session.setVoiceActivation(threshold ?? null)) return true;
  if (routeChanged) await session.setDevices({ inputId, outputId });
  return false;
}
