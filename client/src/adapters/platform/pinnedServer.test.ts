import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadPinnedServer } from "./pinnedServer";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock(import("@tauri-apps/api/core"), async (original) => ({ ...(await original()), invoke }));

let workerUrl: string;
let serverKind: string;

beforeEach(() => {
  // Start as the packaged friends client.
  vi.stubGlobal("isTauri", true);
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_DADIS_SERVER_URL", undefined);
  vi.stubEnv("VITE_DADIS_LOCAL_HOST", undefined);
  vi.stubEnv("VITE_DADIS_LOCAL_PORT", undefined);
  vi.stubEnv("VITE_DADIS_VOICE_BACKEND", "auto");
  workerUrl = "https://voice.example.org/";
  serverKind = "cloudflare";
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "server_kind") return serverKind;
    return command === "worker_url" ? workerUrl : "lobby-code";
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("asks the desktop shell for the lobby code of the normalized server", async () => {
  vi.stubEnv("VITE_DADIS_SERVER_URL", "https://other.example.org");
  expect(await loadPinnedServer()).toEqual({
    kind: "cloudflare",
    url: "https://voice.example.org",
    lobbyCode: "lobby-code",
  });
  expect(invoke.mock.calls).toEqual([
    ["worker_url"],
    ["lobby_key", { server: "https://voice.example.org" }],
    ["server_kind"],
  ]);
});

it("knows that the build is for an own server", async () => {
  serverKind = "vps";
  expect(await loadPinnedServer()).toMatchObject({ kind: "vps" });
});

it("is the default for a packaged client without a selected backend", async () => {
  vi.stubEnv("VITE_DADIS_VOICE_BACKEND", undefined);
  expect(await loadPinnedServer()).toBeDefined();
});

it("keeps the server but sends an empty code when the shell refuses it", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "worker_url") return workerUrl;
    if (command === "server_kind") return serverKind;
    throw new Error("refused");
  });
  expect(await loadPinnedServer()).toMatchObject({
    url: "https://voice.example.org",
    lobbyCode: "",
  });
});

it.each(["", "http://voice.example.org"])("rejects the unsafe build address %j", async (address) => {
  workerUrl = address;
  await expect(loadPinnedServer()).rejects.toThrow();
  expect(invoke).toHaveBeenCalledOnce();
});

it.each([
  ["a browser", () => vi.stubGlobal("isTauri", false)],
  ["a development build", () => vi.stubEnv("DEV", true)],
  ["a local host", () => vi.stubEnv("VITE_DADIS_LOCAL_HOST", "localhost")],
  ["a local port", () => vi.stubEnv("VITE_DADIS_LOCAL_PORT", "3100")],
  ["a selected backend", () => vi.stubEnv("VITE_DADIS_VOICE_BACKEND", "livekit")],
])("pins nothing for %s", async (_name, change) => {
  change();
  expect(await loadPinnedServer()).toBeUndefined();
  expect(invoke).not.toHaveBeenCalled();
});
