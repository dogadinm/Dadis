import { expect, it } from "vitest";
import { normalizeServerUrl, ServerUrlError } from "./serverUrl";

it("allows local HTTP and normalizes HTTPS origins", () => {
  expect(normalizeServerUrl("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
  expect(normalizeServerUrl("http://localhost:3000")).toBe("http://localhost:3000");
  expect(normalizeServerUrl(" HTTPS://VOICE.EXAMPLE.ORG:443/ ")).toBe("https://voice.example.org");
});

it.each([
  ["invalid", "invalidAddress"],
  ["http://outside.test", "unsupportedProtocol"],
  ["https://me:password@outside.test", "notOrigin"],
  ["https://voice.example.org/api", "notOrigin"],
  ["https://voice.example.org?x=1", "notOrigin"],
  ["https://voice.example.org#anchor", "notOrigin"],
] as const)("returns a typed error for %s", (address, kind) => {
  expect(() => normalizeServerUrl(address)).toThrow(new ServerUrlError(kind));
});
