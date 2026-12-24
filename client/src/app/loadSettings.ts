import type { AudioDevices } from "../features/settings/AudioDevices";
import type { ClientSettings, SettingsStore } from "../features/settings/SettingsStore";

// Dadis before accounts generated such names. They are not worth suggesting for an account.
export function isGuestName(name: string) {
  return /^Гость \d{4}$/.test(name);
}

// Saved settings adjusted to this build and to what the system can do.
export function loadSettings(
  store: SettingsStore,
  devices: AudioDevices,
  pinnedUrl?: string,
): ClientSettings {
  const settings = { ...store.load() };
  if (pinnedUrl) settings.server = pinnedUrl;
  if (!devices.supportsOutput) settings.audio = { ...settings.audio, outputId: "" };
  return settings;
}
