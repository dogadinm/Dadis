import { expect, it, vi } from "vitest";
import { DadisVoiceAccess } from "./DadisVoiceAccess";
import { voiceBackendSelector } from "./voiceBackend";

function backend(requiresInvitation: boolean) {
  return { requiresInvitation, createAccess: vi.fn(), createEngine: vi.fn() };
}
const backends = { livekit: backend(false), cloudflare: backend(true), custom: backend(false) };
const origin = "https://voice.example.org";
const token = "v1.2000000000." + "a".repeat(43);

it("uses the local backend only for loopback hosts in auto mode", () => {
  const select = voiceBackendSelector(backends);
  expect(select("http://127.0.0.1:3000")).toBe(backends.livekit);
  expect(select("http://localhost:3000")).toBe(backends.livekit);
  expect(select("https://localhost.example.org")).toBe(backends.cloudflare);
  expect(select(origin)).toBe(backends.cloudflare);
  expect(() => select("http://voice.example.org")).toThrow();
});

it("allows a different backend without modifying the session or UI", () => {
  expect(voiceBackendSelector(backends, "custom")(origin)).toBe(backends.custom);
  expect(voiceBackendSelector(backends, "cloudflare")("http://localhost:8787")).toBe(
    backends.cloudflare,
  );
  expect(() => voiceBackendSelector(backends, "typo")).toThrow();
});

it("keeps the invitation out of the URL and encodes both fields", async () => {
  const provider = new DadisVoiceAccess(origin);
  const grant = await provider.request(
    " Игры & чай ",
    " A+B ",
    new AbortController().signal,
    " " + token,
  );
  const url = new URL(grant.url);
  expect(url.origin + url.pathname).toBe("wss://voice.example.org/v1/voice");
  expect([...url.searchParams]).toEqual([
    ["room", "Игры & чай"],
    ["name", "A+B"],
  ]);
  expect(grant.token).toBe(token);
  expect(grant.url).not.toContain(token);
});

it("validates the invitation, inputs and cancellation before opening a socket", async () => {
  const provider = new DadisVoiceAccess("http://localhost:8787");
  const controller = new AbortController();
  const { signal } = controller;
  expect((await provider.request("a", "b", signal, token)).url).toMatch(/^ws:\/\/localhost:8787\//);
  await expect(provider.request("a", "b", signal)).rejects.toMatchObject({ kind: "accessDenied" });
  await expect(provider.request("a", "b", signal, "x,y")).rejects.toMatchObject({
    kind: "accessDenied",
  });
  await expect(provider.request("a\nb", "b", signal, token)).rejects.toMatchObject({
    kind: "invalidInput",
  });
  controller.abort();
  await expect(provider.request("a", "b", signal, token)).rejects.toMatchObject({ name: "AbortError" });
});
