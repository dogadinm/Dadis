import { afterEach, expect, it, vi } from "vitest";
import { defaultServerUrl } from "./defaultServerUrl";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("preserves the host and port selected by the local launcher", () => {
  vi.stubEnv("VITE_DADIS_LOCAL_HOST", "localhost");
  vi.stubEnv("VITE_DADIS_LOCAL_PORT", "3100");
  expect(defaultServerUrl()).toBe("http://localhost:3100");
});

it("uses the page origin in a deployed web client", () => {
  vi.stubEnv("DEV", false);
  vi.stubGlobal("window", { location: { origin: "https://voice.example.org" } });
  expect(defaultServerUrl()).toBe("https://voice.example.org");
});

it("uses the configured Worker origin in a desktop build", () => {
  vi.stubEnv("VITE_DADIS_SERVER_URL", "https://voice.example.org/");
  expect(defaultServerUrl()).toBe("https://voice.example.org");
});
