import { expect, it } from "vitest";
import { defaultAudio, type ClientSettings } from "../features/settings/SettingsStore";
import { loadSettings } from "./loadSettings";

const saved: ClientSettings = {
  server: "https://saved.test",
  room: "lobby",
  name: "Alex",
  accent: "mint",
  audio: { ...defaultAudio, inputId: "usb", outputId: "headphones" },
};

function load(name: string, pinnedUrl?: string, supportsOutput = true) {
  const store = { load: () => ({ ...saved, name }) } as never;
  return loadSettings(store, { supportsOutput } as never, pinnedUrl);
}

it("uses saved settings as they are when the server is not pinned", () => {
  expect(load("")).toEqual({ ...saved, name: "" });
});

it("replaces the saved server and only an unusable name in the pinned build", () => {
  const server = "https://pinned.test";
  expect(load("Alex", server)).toEqual({ ...saved, server });
  for (const name of ["", "  ", "a\nb", "x".repeat(33)])
    expect(load(name, server).name).toMatch(/^Гость \d{4}$/);
});

it("forgets the saved output when the system cannot select one", () => {
  const { audio } = load("Alex", undefined, false);
  expect(audio).toEqual({ ...saved.audio, outputId: "" });
});
