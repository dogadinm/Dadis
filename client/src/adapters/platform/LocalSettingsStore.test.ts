import { defaultAudio } from "../../features/settings/SettingsStore";
import { afterEach, expect, it, vi } from "vitest";
import { LocalSettingsStore } from "./LocalSettingsStore";

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup() {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  return { values, store: new LocalSettingsStore() };
}

it("keeps the accent and the open chat across instances and ignores an unknown accent", () => {
  const { store, values } = setup();
  expect(store.load()).toEqual({ audio: defaultAudio, accent: "lilac", chatOpen: false });
  store.saveAccent("mint");
  store.saveChatOpen(true);
  expect(new LocalSettingsStore().load()).toEqual({
    audio: defaultAudio,
    accent: "mint",
    chatOpen: true,
  });
  values.set("dadis-accent", "unknown");
  expect(store.load().accent).toBe("lilac");
});

it("allows calls with defaults when storage is disabled", () => {
  function blocked() {
    throw new DOMException("Storage blocked", "SecurityError");
  }
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
  const store = new LocalSettingsStore();
  expect(store.load()).toEqual({ audio: defaultAudio, accent: "lilac", chatOpen: false });
  expect(() => store.saveAccent("mint")).not.toThrow();
  expect(() => store.saveChatOpen(true)).not.toThrow();
  expect(() => store.saveAudio(defaultAudio)).not.toThrow();
});

it("keeps the previous shortcut mode on upgrade and saves the new mode and sensitivity", () => {
  const { store, values } = setup();
  const previous = { inputId: "mic", outputId: "phones", pushToTalk: true, talkKey: "F10" };
  values.set("dadis-audio", JSON.stringify(previous));
  const audio = store.load().audio;
  expect(audio).toEqual({
    ...defaultAudio,
    inputId: "mic",
    outputId: "phones",
    mode: "ptt",
    talkKey: "F10",
  });
  const next = { ...audio, mode: "voice" as const, thresholdDb: -42, muteKey: "Mouse4" as const };
  store.saveAudio(next);
  expect(new LocalSettingsStore().load().audio).toEqual(next);
  expect(JSON.parse(values.get("dadis-audio")!)).toEqual(next);
});

it("rejects corrupted audio settings", () => {
  const { store, values } = setup();
  values.set("dadis-audio", "bad json");
  expect(store.load().audio).toEqual(defaultAudio);
  values.set(
    "dadis-audio",
    JSON.stringify({
      talkKey: "invalid",
      muteKey: "invalid",
      inputId: 4,
      outputId: false,
      mode: "invalid",
      thresholdDb: "-55",
    }),
  );
  expect(store.load().audio).toEqual(defaultAudio);
});

it("remembers volumes of people and ignores damaged ones", () => {
  const { store, values } = setup();
  expect(store.loadVolume("person")).toBe(1);
  store.saveVolume("person", 1.5);
  store.saveVolume("other", 0.2);
  store.saveVolume("other", 1);
  const next = new LocalSettingsStore();
  expect(next.loadVolume("person")).toBe(1.5);
  expect(values.get("dadis-volumes")).toBe('{"person":1.5}');

  values.set("dadis-volumes", '{"a":9,"b":"1","c":0}');
  const damaged = new LocalSettingsStore();
  expect(["a", "b", "c"].map((person) => damaged.loadVolume(person))).toEqual([1, 1, 0]);
  values.set("dadis-volumes", "{");
  expect(new LocalSettingsStore().loadVolume("a")).toBe(1);
});
