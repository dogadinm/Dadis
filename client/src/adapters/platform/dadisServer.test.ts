import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { findServer } from "./dadisServer";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock(import("@tauri-apps/api/core"), async (original) => ({ ...(await original()), invoke }));

let embedded: string;

beforeEach(() => {
  // Start as the packaged Dadis.exe.
  vi.stubGlobal("isTauri", true);
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_DADIS_SERVER_URL", undefined);
  vi.stubEnv("VITE_DADIS_LOBBY_CODE", undefined);
  embedded = "https://voice.example.org/";
  invoke
    .mockReset()
    .mockImplementation(async (command: string) => (command === "server_url" ? embedded : "lobby-code"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("asks the desktop shell for the embedded server and its code", async () => {
  vi.stubEnv("VITE_DADIS_SERVER_URL", "https://other.example.org");
  expect(await findServer()).toEqual({ url: "https://voice.example.org", lobbyCode: "lobby-code" });
  expect(invoke.mock.calls).toEqual([
    ["server_url"],
    ["lobby_key", { server: "https://voice.example.org" }],
  ]);
});

it("keeps the server but has no code when the shell refuses it", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "server_url") return embedded;
    throw new Error("refused");
  });
  expect(await findServer()).toEqual({ url: "https://voice.example.org", lobbyCode: "" });
});

it.each(["", "http://voice.example.org"])("rejects the unsafe build address %j", async (address) => {
  embedded = address;
  await expect(findServer()).rejects.toThrow();
  expect(invoke).toHaveBeenCalledOnce();
});

it("uses the server on this computer in a development window", async () => {
  vi.stubEnv("DEV", true);
  expect(await findServer()).toEqual({
    url: "http://127.0.0.1:3000",
    lobbyCode: "local-lobby-code",
  });
  expect(invoke).not.toHaveBeenCalled();
});

it("uses the origin of the page in a browser", async () => {
  vi.stubGlobal("isTauri", false);
  vi.stubGlobal("window", { location: { origin: "http://localhost:3100" } });
  expect((await findServer()).url).toBe("http://localhost:3100");
});

it("prefers the settings of the build in a browser", async () => {
  vi.stubGlobal("isTauri", false);
  vi.stubEnv("VITE_DADIS_SERVER_URL", "http://127.0.0.1:3100/");
  vi.stubEnv("VITE_DADIS_LOBBY_CODE", "another-local-code");
  expect(await findServer()).toEqual({
    url: "http://127.0.0.1:3100",
    lobbyCode: "another-local-code",
  });
});
