// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DadisLobby } from "./DadisLobby";

const key = "u1.test-device-key_1234";
const group = { id: "dd6c439a-fad2-4726-bc75-f7af3c8dd4b1", name: "Друзья" };
const origin = "https://lobby.example.test";
const sockets: Socket[] = [];
const checkAccount = vi.fn();
let lobby: DadisLobby;

class Socket {
  static readonly OPEN = 1;
  readyState = Socket.OPEN;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  onerror?: () => void;
  send = vi.fn();
  close = vi.fn();

  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    sockets.push(this);
  }

  emit(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", Socket);
  checkAccount.mockClear();
  lobby = new DadisLobby(origin, () => key, checkAccount);
});

afterEach(() => {
  lobby.disconnect();
  sockets.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function join() {
  lobby.connect("Alex");
  const socket = sockets.at(-1)!;
  socket.emit({ type: "groups", groups: [group] });
  return socket;
}

it("admits only after a group list and keeps credentials out of the URL and all snapshots", () => {
  const { getSnapshot, subscribe, voiceToken } = lobby;
  const initial = getSnapshot();
  const changed = vi.fn();
  const unsubscribe = subscribe(changed);
  expect(getSnapshot()).toBe(initial);
  lobby.connect(" A + Б ");
  lobby.connect("second");
  expect(sockets).toHaveLength(1);
  const [socket] = sockets;
  const url = new URL(socket.url);
  expect(url.origin + url.pathname).toBe("wss://lobby.example.test/v1/lobby");
  expect([...url.searchParams]).toEqual([
    ["name", "A + Б"],
    ["chat", "1"],
    ["calls", "1"],
    ["online", "1"],
  ]);
  expect(socket.protocols).toEqual(["dadis.lobby.v1", key]);
  expect(getSnapshot()).toEqual({ phase: "connecting", groups: [], calls: [], online: [], error: null });
  expect(voiceToken(group.id)).toBeUndefined();
  socket.emit({ type: "groups", groups: [{ ...group, unknown: key }] });
  expect(getSnapshot()).toEqual({
    phase: "online",
    groups: [group],
    calls: [],
    online: [],
    error: null,
  });
  expect(voiceToken(group.id)).toBe(key);
  expect(voiceToken("unknown")).toBeUndefined();
  expect(socket.send).not.toHaveBeenCalled();
  expect(changed).toHaveBeenCalledTimes(2);
  unsubscribe();
  socket.emit({ type: "groups", groups: [] });
  expect(voiceToken(group.id)).toBeUndefined();
  expect(changed).toHaveBeenCalledTimes(2);
});

it("limits unencrypted WebSockets to loopback", () => {
  expect(() => new DadisLobby("http://example.test", () => key)).toThrow();
  lobby = new DadisLobby("http://127.0.0.1:3000", () => key);
  join();
  expect(sockets[0].url).toBe("ws://127.0.0.1:3000/v1/lobby?name=Alex&chat=1&calls=1&online=1");
});

it("does not connect without a signed-in account or a valid name", () => {
  for (const name of [" ", "a\nb", "🎧".repeat(33)]) {
    lobby.connect(name);
    expect(lobby.getSnapshot().error).toBe("invalid_name");
  }
  lobby = new DadisLobby(origin, () => undefined);
  lobby.connect("Alex");
  expect(lobby.getSnapshot().error).toBe("signed_out");
  expect(sockets).toHaveLength(0);
});

it("uses server-authoritative groups and exposes command errors without dropping a connection", () => {
  const socket = join();
  lobby.create(" ");
  expect(lobby.getSnapshot().error).toBe("invalid_name");
  lobby.remove("missing");
  expect(lobby.getSnapshot().error).toBe("missing");
  expect(socket.send).not.toHaveBeenCalled();
  lobby.create("  Друзья  ");
  expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ type: "create", name: "Друзья" }));
  expect(lobby.getSnapshot().error).toBeNull();
  socket.emit({ type: "error", code: "duplicate" });
  expect(lobby.getSnapshot()).toEqual({
    phase: "online",
    groups: [group],
    calls: [],
    online: [],
    error: "duplicate",
  });
  lobby.remove(group.id);
  expect(socket.send).toHaveBeenLastCalledWith(JSON.stringify({ type: "delete", id: group.id }));
  expect(lobby.getSnapshot().groups).toEqual([group]);
  socket.emit({ type: "groups", groups: [] });
  expect(lobby.getSnapshot().groups).toEqual([]);
});

it("rejects malformed group data without retaining stale credentials or arbitrary errors", () => {
  for (const event of [
    null,
    { groups: [group] },
    { type: "groups", groups: [group, group] },
    { type: "groups", groups: [{ ...group, id: "/" }] },
    { type: "groups", groups: [{ ...group, name: "" }] },
  ]) {
    const socket = join();
    socket.emit(event);
    expect(socket.close).toHaveBeenCalledOnce();
    expect(lobby.getSnapshot()).toEqual({
      phase: "offline",
      groups: [],
      calls: [],
      online: [],
      error: "invalid_message",
    });
    expect(lobby.voiceToken(group.id)).toBeUndefined();
  }
});

it("shows who is in the calls until the connection is lost", () => {
  const call = { group: group.id, people: [{ id: "bob", name: "Боб" }] };
  lobby.connect("Alex");
  // The first two messages come in any order, but only the groups admit.
  sockets[0].emit({ type: "calls", calls: [call] });
  expect(lobby.getSnapshot()).toMatchObject({ phase: "connecting", calls: [call] });
  sockets[0].emit({ type: "groups", groups: [group] });
  expect(lobby.getSnapshot()).toMatchObject({ phase: "online", calls: [call] });

  sockets[0].onclose?.();
  expect(lobby.getSnapshot()).toMatchObject({ groups: [group], calls: [] });
  vi.advanceTimersByTime(500);
  sockets[1].emit({ type: "groups", groups: [group] });
  sockets[1].emit({ type: "calls", calls: [call] });
  expect(lobby.getSnapshot().calls).toEqual([call]);
  sockets[1].emit({ type: "calls", calls: [{ group: group.id, people: [{ id: "bob" }] }] });
  expect(lobby.getSnapshot()).toMatchObject({ phase: "offline", calls: [] });
});

it("shows who has Dadis open until the connection is lost", () => {
  const people = [{ id: "bob", name: "Боб" }];
  const socket = join();
  socket.emit({ type: "online", people });
  expect(lobby.getSnapshot()).toMatchObject({ phase: "online", online: people });
  socket.onclose?.();
  expect(lobby.getSnapshot()).toMatchObject({ phase: "reconnecting", online: [] });
  vi.advanceTimersByTime(500);
  sockets[1].emit({ type: "online", people: [{ id: "bob" }] });
  expect(lobby.getSnapshot()).toMatchObject({ phase: "offline", online: [] });
});

it("pings also while the groups change often", () => {
  const socket = join();
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(20_000);
    socket.emit({ type: "groups", groups: [group] });
  }
  expect(socket.send).toHaveBeenCalledWith("ping");
});

it("ignores what only a newer version knows", () => {
  const socket = join();
  const state = lobby.getSnapshot();
  socket.emit({ type: "presence", people: [] });
  expect(lobby.getSnapshot()).toBe(state);
  socket.emit({ type: "error", code: "unknown" });
  expect(lobby.getSnapshot()).toEqual({
    phase: "online",
    groups: [group],
    calls: [],
    online: [],
    error: "server",
  });
});

it("redacts constructor errors and does not retry rejected initial credentials", () => {
  vi.stubGlobal(
    "WebSocket",
    class {
      constructor() {
        throw new Error("Protocol " + key);
      }
    },
  );
  lobby.connect("Alex");
  expect(lobby.getSnapshot()).toEqual({
    phase: "offline",
    groups: [],
    calls: [],
    online: [],
    error: "connection",
  });
  vi.stubGlobal("WebSocket", Socket);
  lobby.connect("Alex");
  sockets[0].onerror?.();
  expect(lobby.getSnapshot().phase).toBe("offline");
  expect(vi.getTimerCount()).toBe(0);
  // The computer may have been signed out elsewhere, but the browser does not say so.
  expect(checkAccount).toHaveBeenCalledTimes(2);
});

it("times out a silent initial connection even if a stray pong arrives", () => {
  lobby.connect("Alex");
  sockets[0].onmessage?.({ data: "pong" });
  vi.advanceTimersByTime(15_000);
  expect(lobby.getSnapshot()).toEqual({
    phase: "offline",
    groups: [],
    calls: [],
    online: [],
    error: "timeout",
  });
  expect(vi.getTimerCount()).toBe(0);
});

it("preserves the sidebar during a brief outage, clears voice access and never replays mutations", () => {
  const socket = join();
  lobby.create("Test");
  socket.onclose?.();
  expect(lobby.getSnapshot()).toEqual({
    phase: "reconnecting",
    groups: [group],
    calls: [],
    online: [],
    error: null,
  });
  expect(lobby.voiceToken(group.id)).toBeUndefined();
  lobby.create("Other");
  lobby.remove(group.id);
  vi.advanceTimersByTime(500);
  const next = sockets[1];
  expect(next.protocols).toEqual(socket.protocols);
  next.emit({ type: "groups", groups: [] });
  expect(lobby.getSnapshot()).toEqual({
    phase: "online",
    groups: [],
    calls: [],
    online: [],
    error: null,
  });
  expect(next.send).not.toHaveBeenCalled();
});

it("closes failed sends and keeps trying until the server is back", () => {
  const socket = join();
  socket.send.mockImplementationOnce(() => {
    throw new Error("offline");
  });
  lobby.remove(group.id);
  expect(socket.close).toHaveBeenCalledOnce();
  expect(checkAccount).not.toHaveBeenCalled();
  const failures = [
    (next: Socket) => next.onerror?.(),
    (next: Socket) => next.emit({ type: "error", code: "server" }),
    () => vi.advanceTimersByTime(15_000),
    (next: Socket) => next.onclose?.(),
    (next: Socket) => next.onclose?.(),
  ];
  [500, 1500, 4000, 10_000, 10_000].forEach((pause, i) => {
    vi.advanceTimersByTime(pause - 1);
    expect(sockets).toHaveLength(i + 1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(i + 2);
    failures[i](sockets.at(-1)!);
    expect(lobby.getSnapshot()).toEqual({
      phase: "reconnecting",
      groups: [group],
      calls: [],
      online: [],
      error: null,
    });
    expect(checkAccount).toHaveBeenCalledTimes(i + 1);
  });
  expect(lobby.voiceToken(group.id)).toBeUndefined();
  vi.advanceTimersByTime(10_000);
  sockets.at(-1)!.emit({ type: "groups", groups: [group] });
  expect(lobby.getSnapshot().phase).toBe("online");
});

it("checks idle sockets for ping/pong and cancels recovery on logout", () => {
  const socket = join();
  vi.advanceTimersByTime(25_000);
  expect(socket.send).toHaveBeenCalledWith("ping");
  socket.onmessage?.({ data: "pong" });
  vi.advanceTimersByTime(25_000);
  expect(lobby.getSnapshot().phase).toBe("online");
  vi.advanceTimersByTime(25_000);
  expect(lobby.getSnapshot().phase).toBe("reconnecting");
  lobby.disconnect();
  vi.runAllTimers();
  expect(sockets).toHaveLength(1);
  expect(lobby.getSnapshot()).toEqual({
    phase: "offline",
    groups: [],
    calls: [],
    online: [],
    error: null,
  });
});

it("cancels a pending connection and ignores events from a previous login", () => {
  lobby.connect("Alex");
  const old = sockets[0];
  const late = old.onmessage;
  const closed = old.onclose;
  lobby.disconnect();
  expect(vi.getTimerCount()).toBe(0);
  expect(old.close).toHaveBeenCalledOnce();
  join();
  const state = lobby.getSnapshot();
  late?.({ data: '{"type":"groups","groups":[]}' });
  closed?.();
  expect(lobby.getSnapshot()).toBe(state);
});

it("passes news of the chats on without changing the lobby", () => {
  const heard = vi.fn();
  lobby.watchChat(heard);
  const socket = join();
  const before = lobby.getSnapshot();
  const author = { id: "1", name: "Вася" };
  const message = { id: "2", number: 3, author, text: "Привет", sent_at: 4 };
  const news = [
    { type: "message", group: group.id, message },
    { type: "removed", group: group.id, id: "2" },
  ];
  news.forEach((event) => socket.emit(event));
  expect(heard.mock.calls).toEqual(news.map((event) => [event]));
  expect(lobby.getSnapshot()).toBe(before);
  socket.emit({ type: "message", group: group.id, message: { ...message, number: "3" } });
  expect(lobby.getSnapshot().error).toBe("invalid_message");
  expect(heard).toHaveBeenCalledTimes(2);
});
