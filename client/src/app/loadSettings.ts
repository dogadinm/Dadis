import type { AudioDevices } from "../features/settings/AudioDevices";
import type { ClientSettings, SettingsStore } from "../features/settings/SettingsStore";

// Saved settings adjusted to what the system can do.
export function loadSettings(store: SettingsStore, devices: AudioDevices): ClientSettings {
  const settings = store.load();
  if (devices.supportsOutput) return settings;
  return { ...settings, audio: { ...settings.audio, outputId: "" } };
}
