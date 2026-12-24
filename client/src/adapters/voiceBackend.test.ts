import { expect, it, vi } from "vitest";
import { voiceBackendSelector } from "./voiceBackend";

function backend() {
  return { createAccess: vi.fn(), createEngine: vi.fn() };
}
const backends = { livekit: backend(), vps: backend(), custom: backend() };
const origin = "https://voice.example.org";

it("uses the local backend only for loopback hosts in auto mode", () => {
  const select = voiceBackendSelector(backends);
  expect(select("http://127.0.0.1:3000")).toBe(backends.livekit);
  expect(select("http://localhost:3000")).toBe(backends.livekit);
  expect(select("https://localhost.example.org")).toBe(backends.vps);
  expect(select(origin)).toBe(backends.vps);
  expect(() => select("http://voice.example.org")).toThrow();
});

it("allows a different backend without modifying the session or UI", () => {
  expect(voiceBackendSelector(backends, "custom")(origin)).toBe(backends.custom);
  expect(voiceBackendSelector(backends, "vps")("http://localhost:3000")).toBe(backends.vps);
  expect(() => voiceBackendSelector(backends, "typo")).toThrow();
});
