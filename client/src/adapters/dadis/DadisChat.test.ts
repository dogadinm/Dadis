// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LobbySnapshot } from "../../features/lobby/Lobby";
import type { ChatMessage, NewMessage } from "../../shared/protocol.generated";
import { DadisChat } from "./DadisChat";
import type { ChatNews } from "./lobbyProtocol";

const origin = "https://dadis.example.test";
const vasya = { id: "vasya", name: "Вася" };
const petya = { id: "petya", name: "Петя" };

const message = (number: number, author = petya): ChatMessage => ({
  id: "m" + number,
  number,
  author,
  text: "text " + number,
  sent_at: number,
});
const page = (numbers: number[], more = false) => ({
  me: vasya.id,
  messages: numbers.map((number) => message(number)),
  more,
});

type Handler = (method: string, path: string, body?: NewMessage) => Promise<[number, unknown]>;

let handle: ReturnType<typeof vi.fn<Handler>>;
let chat: DadisChat;
let tell: (news: ChatNews) => void;
let setLobby: (state: Partial<LobbySnapshot>) => void;
let token: string | undefined;

beforeEach(() => {
  token = "u1.device";
  handle = vi.fn<Handler>(async () => [200, page([])]);
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe(origin);
    expect(init.headers).toMatchObject({ Authorization: "Bearer u1.device" });
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const answer = handle(init.method!, url.pathname + url.search, body);
    const aborted = new Promise<never>((_, reject) => {
      init.signal!.addEventListener("abort", () => reject(new Error("aborted")));
    });
    const [status, value] = await Promise.race([answer, aborted]);
    return new Response(status === 204 ? null : JSON.stringify(value), { status });
  });
  let state: LobbySnapshot = { phase: "online", groups: [], calls: [], online: [], error: null };
  const listeners = new Set<() => void>();
  chat = new DadisChat(origin, () => token, {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watchChat(listener) {
      tell = listener;
    },
  });
  setLobby = (changes) => {
    state = { ...state, ...changes };
    listeners.forEach((listener) => listener());
  };
});

afterEach(() => vi.unstubAllGlobals());

const texts = () => chat.getSnapshot().items.map(({ text }) => text);
const numbers = () => chat.getSnapshot().items.map(({ id }) => Number(id.slice(1)));
const ready = () => vi.waitFor(() => expect(chat.getSnapshot().phase).toBe("ready"));

async function openWith(first: ReturnType<typeof page>) {
  handle.mockResolvedValueOnce([200, first]);
  chat.open("games");
  await ready();
}

// An answer that comes only when the test allows it.
function later() {
  let resolve!: (answer: [number, unknown]) => void;
  handle.mockReturnValueOnce(new Promise((done) => (resolve = done)));
  return resolve;
}

it("reads the latest messages and the older ones before them", async () => {
  await openWith(page([4, 5], true));
  expect(handle).toHaveBeenLastCalledWith("GET", "/v1/groups/games/messages", undefined);
  const answer = later();
  chat.loadOlder();
  chat.loadOlder();
  expect(chat.getSnapshot().loadingOlder).toBe(true);
  answer([200, page([2, 3])]);
  await vi.waitFor(() => expect(numbers()).toEqual([2, 3, 4, 5]));
  expect(handle).toHaveBeenCalledTimes(2);
  expect(handle).toHaveBeenLastCalledWith("GET", "/v1/groups/games/messages?before=4", undefined);
  expect(chat.getSnapshot()).toMatchObject({ more: false, loadingOlder: false });
});

it("hears about messages of the open group only, in the order of the server", async () => {
  await openWith(page([1]));
  tell({ type: "message", group: "games", message: message(4, vasya) });
  tell({ type: "message", group: "games", message: message(3) });
  tell({ type: "message", group: "games", message: message(3) });
  tell({ type: "message", group: "music", message: message(5) });
  expect(numbers()).toEqual([1, 3, 4]);
  expect(chat.getSnapshot().items.map(({ own }) => own)).toEqual([false, false, true]);
  tell({ type: "removed", group: "music", id: "m1" });
  tell({ type: "removed", group: "games", id: "m3" });
  expect(numbers()).toEqual([1, 4]);
});

it("does not lose or revive what happens while the messages are being read", async () => {
  const answer = later();
  chat.open("games");
  tell({ type: "message", group: "games", message: message(3) });
  tell({ type: "removed", group: "games", id: "m1" });
  answer([200, page([1, 2], true)]);
  await ready();
  expect(numbers()).toEqual([2, 3]);
  expect(chat.getSnapshot().more).toBe(true);
});

it("reads again after a lost connection and leaves no gap", async () => {
  await openWith(page([3, 4, 5], true));
  handle.mockResolvedValueOnce([200, page([2])]);
  chat.loadOlder();
  await vi.waitFor(() => expect(numbers()).toEqual([2, 3, 4, 5]));

  // 4 and 5 were deleted meanwhile, 6 is new. The older messages stay.
  handle.mockResolvedValueOnce([200, page([3, 6], true)]);
  setLobby({ phase: "reconnecting" });
  setLobby({ phase: "online" });
  await vi.waitFor(() => expect(numbers()).toEqual([2, 3, 6]));
  expect(chat.getSnapshot().more).toBe(false);

  // Too much was missed, so the old part is read again when needed.
  handle.mockResolvedValueOnce([200, page([60, 61], true)]);
  setLobby({ phase: "reconnecting" });
  setLobby({ phase: "online" });
  await vi.waitFor(() => expect(numbers()).toEqual([60, 61]));
  expect(chat.getSnapshot().more).toBe(true);
});

it("ignores an answer for a chat that is closed", async () => {
  const answer = later();
  chat.open("games");
  chat.close();
  await openWith({ ...page([7]) });
  answer([200, page([1])]);
  await Promise.resolve();
  expect(numbers()).toEqual([7]);
});

it("sends one message after another and shows each only once", async () => {
  await openWith(page([]));
  const first = later();
  chat.send(" раз ");
  chat.send("два");
  expect(texts()).toEqual(["раз", "два"]);
  expect(chat.getSnapshot().items[0]).toMatchObject({ own: true, state: "sending" });
  expect(handle).toHaveBeenCalledTimes(2);
  const sent = handle.mock.lastCall![2]!;
  const saved = { ...message(1, vasya), ...sent };
  // The lobby may be faster than the answer.
  tell({ type: "message", group: "games", message: saved });
  expect(chat.getSnapshot().items.map(({ state }) => state)).toEqual(["sent", "sending"]);
  handle.mockImplementationOnce(async (_method, _path, body) => [
    200,
    { ...message(2, vasya), ...body },
  ]);
  first([200, saved]);
  await vi.waitFor(() => expect(chat.getSnapshot().items[1].state).toBe("sent"));
  expect(texts()).toEqual(["раз", "два"]);
  chat.send("  ");
  expect(chat.getSnapshot().error).toBe("invalid_message");
});

it("repeats a failed message under the same ID and can give it up", async () => {
  await openWith(page([]));
  handle.mockRejectedValueOnce(new TypeError("offline"));
  chat.send("важное");
  await vi.waitFor(() => expect(chat.getSnapshot().items[0].state).toBe("failed"));
  expect(chat.getSnapshot().error).toBe("network");
  const { id } = handle.mock.lastCall![2]!;
  handle.mockResolvedValueOnce([429, { code: "rate_limited" }]);
  chat.resend(id);
  await vi.waitFor(() => expect(chat.getSnapshot().error).toBe("rate_limited"));
  expect(handle.mock.lastCall![2]!.id).toBe(id);
  chat.discard(id);
  expect(texts()).toEqual([]);
});

it("keeps unsent messages of a closed chat until the person signs out", async () => {
  await openWith(page([]));
  handle.mockRejectedValueOnce(new TypeError("offline"));
  chat.send("важное");
  await vi.waitFor(() => expect(chat.getSnapshot().error).toBe("network"));
  chat.close();
  await openWith(page([]));
  expect(texts()).toEqual(["важное"]);
  setLobby({ phase: "offline", error: "connection" });
  expect(texts()).toEqual(["важное"]);
  setLobby({ phase: "offline", error: null });
  expect(chat.getSnapshot().group).toBeUndefined();
  setLobby({ phase: "online" });
  await openWith(page([]));
  expect(texts()).toEqual([]);
});

it("deletes a message only when the server agrees", async () => {
  await openWith(page([1, 2]));
  handle.mockResolvedValueOnce([403, { code: "not_yours" }]);
  chat.remove("m1");
  await vi.waitFor(() => expect(chat.getSnapshot().error).toBe("not_yours"));
  expect(numbers()).toEqual([1, 2]);
  handle.mockResolvedValueOnce([204, null]);
  chat.remove("m1");
  await vi.waitFor(() => expect(numbers()).toEqual([2]));
  expect(handle).toHaveBeenLastCalledWith("DELETE", "/v1/groups/games/messages/m1", undefined);
});

it("explains why a chat did not open and tries again", async () => {
  for (const [answer, error] of [
    [[404, null], "unsupported"],
    [[404, { code: "missing" }], "missing"],
    [[500, { code: "new-code" }], "server"],
    [[200, { me: "vasya", messages: [{ id: 1 }], more: false }], "server"],
  ] as [[number, unknown], string][]) {
    handle.mockResolvedValueOnce(answer);
    chat.open("games");
    await vi.waitFor(() => expect(chat.getSnapshot()).toMatchObject({ phase: "failed", error }));
    chat.close();
  }
  token = undefined;
  chat.open("games");
  await vi.waitFor(() => expect(chat.getSnapshot().error).toBe("signed_out"));
  token = "u1.device";
  handle.mockResolvedValueOnce([200, page([1])]);
  chat.reload();
  await ready();
  expect(chat.getSnapshot().error).toBeNull();
});
