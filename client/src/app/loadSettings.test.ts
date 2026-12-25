import { expect, it } from "vitest";
import { defaultAudio, type ClientSettings } from "../features/settings/SettingsStore";
import { loadSettings } from "./loadSettings";

const saved: ClientSettings = {
  chatOpen: true,
  accent: "mint",
  audio: { ...defaultAudio, inputId: "usb", outputId: "headphones" },
};

it("forgets the saved output only when the system cannot select one", () => {
  const load = (supportsOutput: boolean) =>
    loadSettings({ load: () => saved } as never, { supportsOutput } as never);
  expect(load(true)).toEqual(saved);
  expect(load(false)).toEqual({ ...saved, audio: { ...saved.audio, outputId: "" } });
});
