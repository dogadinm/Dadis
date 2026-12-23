import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveKitVoiceAccess } from "./LiveKitVoiceAccess";

const server = "https://voice.example.org";
const local = "http://127.0.0.1:3000";
const credentials = { token: "test", url: "wss://media.example.org" };

function request(origin = server, signal = new AbortController().signal) {
  return new LiveKitVoiceAccess(origin).request("\u0085игры & музыка ", " Рома+1\u0085", signal);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("LiveKitVoiceAccess", () => {
  it.each([
    [" ", "Alex", "missingFields"],
    ["room", "🎧".repeat(33), "nameTooLong"],
    ["🎮".repeat(65), "Alex", "roomTooLong"],
  ])("rejects invalid input before HTTP (%s, %s)", async (room, name, kind) => {
    const fetchToken = vi.fn();
    vi.stubGlobal("fetch", fetchToken);
    const provider = new LiveKitVoiceAccess(server);
    await expect(provider.request(room, name, new AbortController().signal)).rejects.toMatchObject({
      kind,
    });
    expect(fetchToken).not.toHaveBeenCalled();
  });

  it("encodes trimmed parameters and omits credentials", async () => {
    const fetchToken = vi.fn<typeof fetch>().mockResolvedValue(Response.json(credentials));
    vi.stubGlobal("fetch", fetchToken);
    await expect(request()).resolves.toEqual({ ...credentials, room: "игры & музыка", name: "Рома+1" });
    const [url, options] = fetchToken.mock.calls[0];
    const endpoint = new URL(String(url));
    expect(endpoint.origin + endpoint.pathname).toBe(server + "/api/token");
    expect(endpoint.searchParams.get("name")).toBe("Рома+1");
    expect(endpoint.searchParams.get("room")).toBe("игры & музыка");
    expect(options).toMatchObject({ credentials: "omit", redirect: "error" });
  });

  it("sends the lobby token in a header, never in the address", async () => {
    const fetchToken = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(credentials));
    vi.stubGlobal("fetch", fetchToken);
    const access = new LiveKitVoiceAccess(server);
    const { signal } = new AbortController();
    await access.request("room", "Alex", signal, "l1.secret");
    await access.request("room", "Alex", signal);
    const [[url, withToken], [, without]] = fetchToken.mock.calls;
    expect(withToken?.headers).toEqual({ Authorization: "Bearer l1.secret" });
    expect(String(url)).not.toContain("secret");
    expect(without?.headers).toBeUndefined();
  });

  it.each([
    [400, "invalidInput"],
    [401, "accessDenied"],
    [403, "accessDenied"],
    [500, "server"],
  ] as const)("preserves HTTP %i with a distinct error category", async (status, kind) => {
    vi.stubGlobal("fetch", async () => new Response(null, { status }));
    await expect(request()).rejects.toMatchObject({ status, kind });
  });

  it("allows unencrypted media only if both endpoints are local", async () => {
    const media = { token: "test", url: "ws://localhost:7880" };
    vi.stubGlobal("fetch", async () => Response.json(media));
    await expect(request(local)).resolves.toMatchObject(media);
    await expect(request(server)).rejects.toMatchObject({ kind: "invalidResponse" });
  });

  it.each([
    "not-json",
    JSON.stringify({ token: "", url: credentials.url }),
    JSON.stringify({ token: "test", url: "not-a-url" }),
    JSON.stringify({ token: "test", url: "ws://outside.test" }),
    JSON.stringify({ token: "test", url: "wss://media.example.org?token=test" }),
  ])("rejects malformed or unsupported token response %s", async (body) => {
    vi.stubGlobal("fetch", async () => new Response(body));
    await expect(request(local)).rejects.toMatchObject({ kind: "invalidResponse" });
  });

  it("aborts an in-flight fetch without converting cancellation into a network failure", async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      (_url: URL, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const pending = request(server, controller.signal);
    controller.abort();
    await expect(pending).rejects.toBe(controller.signal.reason);
  });

  it("reports a timeout as a network error", async () => {
    const timeout = new DOMException("Timeout", "TimeoutError");
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort(timeout));
    vi.stubGlobal("fetch", (_url: URL, { signal }: { signal: AbortSignal }) => signal.throwIfAborted());
    await expect(request()).rejects.toMatchObject({ kind: "network", cause: timeout });
  });
});
