import { chromium } from "playwright-core";

// Chromium that stays silent and may start playback without a click.
export function launchBrowser(args = []) {
  return chromium.launch({
    channel: process.env.DADIS_BROWSER || "chrome",
    args: [
      "--mute-audio",
      "--autoplay-policy=no-user-gesture-required",
      ...args,
    ],
  });
}
