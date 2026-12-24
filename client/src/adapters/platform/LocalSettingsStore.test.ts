import { defaultAudio } from "../../features/settings/SettingsStore";
import { afterEach, expect, it, vi } from "vitest";
import { ServerUrlError } from "../../shared/serverUrl";
import { LocalSettingsStore } from "./LocalSettingsStore";

const fallback = "http://localhost:3100";

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup() {
  const values = new Map([
    ["vc-name", "Саша"],
    ["dadis-room", "друзья"],
    ["dadis-server", "https://old.example.org/"],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  return { values, store: new LocalSettingsStore(fallback) };
}

it("retains v0.2 keys across instances and saves normalized settings", () => {
  const { store } = setup();
  expect(store.load()).toEqual({
    audio: defaultAudio,
    accent: "lilac",
    name: "Саша",
    room: "друзья",
    server: "https://old.example.org",
  });
  store.saveServer("https://new.example.org/");
  store.saveAccent("mint");
  store.saveLastRoom(" команда\u0085", "\u0085Лена ");
  expect(new LocalSettingsStore(fallback).load()).toEqual({
    audio: defaultAudio,
    accent: "mint",
    name: "Лена",
    room: "команда",
    server: "https://new.example.org",
  });
});

it("uses the supplied default for invalid saved URLs and preserves valid settings on invalid writes", () => {
  const { values, store } = setup();
  expect(() => store.saveServer("http://outside.test")).toThrow(ServerUrlError);
  expect(store.load().server).toBe("https://old.example.org");
  values.set("dadis-server", "http://outside.test");
  values.set("dadis-accent", "unknown");
  expect(store.load()).toEqual({
    audio: defaultAudio,
    accent: "lilac",
    name: "Саша",
    room: "друзья",
    server: fallback,
  });
});

it("allows calls with defaults when storage is disabled", () => {
  function blocked() {
    throw new DOMException("Storage blocked", "SecurityError");
  }
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
  const store = new LocalSettingsStore(fallback);
  expect(store.load()).toEqual({
    audio: defaultAudio,
    accent: "lilac",
    server: fallback,
    room: "игры",
    name: "",
  });
  expect(() => store.saveServer("https://voice.example.org")).not.toThrow();
  expect(() => store.saveLastRoom("команда", "Лена")).not.toThrow();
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
  const next = { ...audio, mode: "voice" as const, thresholdDb: -42 };
  store.saveAudio(next);
  expect(new LocalSettingsStore(fallback).load().audio).toEqual(next);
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
  const next = new LocalSettingsStore(fallback);
  expect(next.loadVolume("person")).toBe(1.5);
  expect(values.get("dadis-volumes")).toBe('{"person":1.5}');

  values.set("dadis-volumes", '{"a":9,"b":"1","c":0}');
  const damaged = new LocalSettingsStore(fallback);
  expect(["a", "b", "c"].map((person) => damaged.loadVolume(person))).toEqual([1, 1, 0]);
  values.set("dadis-volumes", "{");
  expect(new LocalSettingsStore(fallback).loadVolume("a")).toBe(1);
});
