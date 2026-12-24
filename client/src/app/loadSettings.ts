import type { AudioDevices } from "../features/settings/AudioDevices";
import type { ClientSettings, SettingsStore } from "../features/settings/SettingsStore";
import { isValidNickname } from "../shared/validation";

function guestName() {
  return `Гость ${1000 + Math.floor(Math.random() * 9000)}`;
}

// A generated name is not worth suggesting for an account.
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
  if (pinnedUrl) {
    settings.server = pinnedUrl;
    // The pinned build enters the lobby by itself, so it always needs a name.
    if (!isValidNickname(settings.name)) settings.name = guestName();
  }
  if (!devices.supportsOutput) settings.audio = { ...settings.audio, outputId: "" };
  return settings;
}
