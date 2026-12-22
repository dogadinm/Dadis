import { expect, it } from "vitest";
import { normalizeServerUrl, ServerUrlError, socketUrl } from "./serverUrl";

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

it("keeps the security of the server address in a WebSocket address", () => {
  expect(socketUrl("https://voice.example.org", "/v1/voice", { room: "Игры & чай", name: "A+B" })).toBe(
    "wss://voice.example.org/v1/voice?room=%D0%98%D0%B3%D1%80%D1%8B+%26+%D1%87%D0%B0%D0%B9&name=A%2BB",
  );
  expect(socketUrl("http://127.0.0.1:8787", "/v1/lobby", { name: "Alex" })).toBe(
    "ws://127.0.0.1:8787/v1/lobby?name=Alex",
  );
});
