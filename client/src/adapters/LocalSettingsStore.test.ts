import { afterEach, expect, it, vi } from "vitest";
import { ServerUrlError } from "../shared/serverUrl";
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
    accent: "lilac",
    name: "Саша",
    room: "друзья",
    server: "https://old.example.org",
  });
  store.saveServer("https://new.example.org/");
  store.saveAccent("mint");
  store.saveLastRoom(" команда\u0085", "\u0085Лена ");
  expect(new LocalSettingsStore(fallback).load()).toEqual({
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
  expect(store.load()).toEqual({ accent: "lilac", name: "Саша", room: "друзья", server: fallback });
});

it("allows calls with defaults when storage is disabled", () => {
  function blocked() {
    throw new DOMException("Storage blocked", "SecurityError");
  }
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
  const store = new LocalSettingsStore(fallback);
  expect(store.load()).toEqual({ accent: "lilac", server: fallback, room: "игры", name: "" });
  expect(() => store.saveServer("https://voice.example.org")).not.toThrow();
  expect(() => store.saveLastRoom("команда", "Лена")).not.toThrow();
});
