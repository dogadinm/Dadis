import { afterEach, expect, it, vi } from "vitest";
import { defaultServerUrl, pinnedDesktopServer } from "./defaultServerUrl";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("pins the Worker only in the packaged friends client", () => {
  vi.stubGlobal("isTauri", true);
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_DADIS_SERVER_URL", undefined);
  vi.stubEnv("VITE_DADIS_LOCAL_HOST", undefined);
  vi.stubEnv("VITE_DADIS_LOCAL_PORT", undefined);
  vi.stubEnv("VITE_DADIS_VOICE_BACKEND", "auto");
  expect(pinnedDesktopServer()).toBe(true);
  expect(defaultServerUrl("https://voice.example.org/")).toBe("https://voice.example.org");
  vi.stubEnv("VITE_DADIS_SERVER_URL", "https://other.example.org");
  expect(defaultServerUrl("https://voice.example.org")).toBe("https://voice.example.org");
  expect(() => defaultServerUrl()).toThrow();
  expect(() => defaultServerUrl("http://voice.example.org")).toThrow();
  vi.stubEnv("VITE_DADIS_LOCAL_PORT", "3100");
  expect(pinnedDesktopServer()).toBe(false);
  vi.stubEnv("VITE_DADIS_LOCAL_PORT", undefined);
  vi.stubEnv("DEV", true);
  expect(pinnedDesktopServer()).toBe(false);
  vi.stubEnv("DEV", false);
  vi.stubGlobal("isTauri", false);
  expect(pinnedDesktopServer()).toBe(false);
});

it("preserves the host and port selected by the local launcher", () => {
  vi.stubEnv("VITE_DADIS_LOCAL_HOST", "localhost");
  vi.stubEnv("VITE_DADIS_LOCAL_PORT", "3100");
  expect(defaultServerUrl()).toBe("http://localhost:3100");
});

it("uses the page origin in a deployed web client", () => {
  vi.stubEnv("DEV", false);
  vi.stubGlobal("window", { location: { origin: "https://voice.example.org" } });
  expect(defaultServerUrl("https://desktop.example.org")).toBe("https://voice.example.org");
});

it("uses an explicitly configured origin outside the pinned desktop build", () => {
  vi.stubEnv("VITE_DADIS_SERVER_URL", "https://voice.example.org/");
  expect(defaultServerUrl()).toBe("https://voice.example.org");
});
