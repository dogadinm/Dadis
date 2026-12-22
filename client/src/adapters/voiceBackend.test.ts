import { expect, it, vi } from "vitest";
import { voiceBackendSelector } from "./voiceBackend";

function backend(requiresInvitation: boolean) {
  return { requiresInvitation, createAccess: vi.fn(), createEngine: vi.fn() };
}
const backends = { livekit: backend(false), cloudflare: backend(true), custom: backend(false) };
const origin = "https://voice.example.org";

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
