// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DadisLobby } from "./DadisLobby";

const code = "test-lobby-code_1234";
const group = { id: "dd6c439a-fad2-4726-bc75-f7af3c8dd4b1", name: "Друзья" };
const origin = "https://lobby.example.test";
const sockets: Socket[] = [];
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
  lobby = new DadisLobby(origin);
});

afterEach(() => {
  lobby.disconnect();
  sockets.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function join() {
  lobby.connect("Alex", code);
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
  lobby.connect(" A + Б ", " " + code + " ");
  lobby.connect("second", code);
  expect(sockets).toHaveLength(1);
  const [socket] = sockets;
  const url = new URL(socket.url);
  expect(url.origin + url.pathname).toBe("wss://lobby.example.test/v1/lobby");
  expect([...url.searchParams]).toEqual([["name", "A + Б"]]);
  expect(socket.protocols).toEqual(["dadis.lobby.v1", "l1." + code]);
  expect(getSnapshot()).toEqual({ phase: "connecting", groups: [], error: null });
  expect(voiceToken(group.id)).toBeUndefined();
  socket.emit({ type: "groups", groups: [{ ...group, unknown: code }] });
  expect(getSnapshot()).toEqual({ phase: "online", groups: [group], error: null });
  expect(voiceToken(group.id)).toBe("l1." + code);
  expect(voiceToken("unknown")).toBeUndefined();
  expect(socket.send).not.toHaveBeenCalled();
  expect(changed).toHaveBeenCalledTimes(2);
  unsubscribe();
  socket.emit({ type: "groups", groups: [] });
  expect(voiceToken(group.id)).toBeUndefined();
  expect(changed).toHaveBeenCalledTimes(2);
});

it("uses the credential it already has without prompting or accepting a replacement", () => {
  lobby = new DadisLobby(origin, () => "u1.device-key");
  lobby.connect("Гость 1234", "");
  expect(sockets[0].protocols).toEqual(["dadis.lobby.v1", "u1.device-key"]);
  lobby.disconnect();
  lobby.connect("Гость 1234", "different-code_12345");
  expect(sockets[1].protocols).toEqual(sockets[0].protocols);
  lobby.disconnect();
  lobby = new DadisLobby(origin, () => undefined);
  lobby.connect("Гость 1234", code);
  expect(lobby.getSnapshot().error).toBe("invalid_code");
  expect(sockets).toHaveLength(2);
});

it("limits unencrypted WebSockets to loopback", () => {
  expect(() => new DadisLobby("http://example.test")).toThrow();
  lobby = new DadisLobby("http://127.0.0.1:8787");
  join();
  expect(sockets[0].url).toBe("ws://127.0.0.1:8787/v1/lobby?name=Alex");
});

it("rejects malformed credentials or names without connecting", () => {
  for (const invalid of ["", "x".repeat(15), "x".repeat(65), code + ",other", "l1." + code]) {
    lobby.connect("Alex", invalid);
    expect(lobby.getSnapshot().error).toBe("invalid_code");
  }
  for (const name of [" ", "a\nb", "🎧".repeat(33)]) {
    lobby.connect(name, code);
    expect(lobby.getSnapshot().error).toBe("invalid_name");
  }
  lobby.clearError();
  expect(lobby.getSnapshot().error).toBeNull();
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
  expect(lobby.getSnapshot()).toEqual({ phase: "online", groups: [group], error: "duplicate" });
  lobby.remove(group.id);
  expect(socket.send).toHaveBeenLastCalledWith(JSON.stringify({ type: "delete", id: group.id }));
  expect(lobby.getSnapshot().groups).toEqual([group]);
  socket.emit({ type: "groups", groups: [] });
  expect(lobby.getSnapshot().groups).toEqual([]);
});

it("rejects malformed group data without retaining stale credentials or arbitrary errors", () => {
  for (const event of [
    null,
    { type: "error", code: "unknown" },
    { type: "groups", groups: [group, group] },
    { type: "groups", groups: [{ ...group, id: "/" }] },
    { type: "groups", groups: [{ ...group, name: "" }] },
  ]) {
    const socket = join();
    socket.emit(event);
    expect(socket.close).toHaveBeenCalledOnce();
    expect(lobby.getSnapshot()).toEqual({ phase: "offline", groups: [], error: "invalid_message" });
    expect(lobby.voiceToken(group.id)).toBeUndefined();
  }
});

it("redacts constructor errors and does not retry rejected initial credentials", () => {
  vi.stubGlobal(
    "WebSocket",
    class {
      constructor() {
        throw new Error("Protocol " + code);
      }
    },
  );
  lobby.connect("Alex", code);
  expect(lobby.getSnapshot()).toEqual({ phase: "offline", groups: [], error: "connection" });
  vi.stubGlobal("WebSocket", Socket);
  lobby.connect("Alex", code);
  sockets[0].onerror?.();
  expect(lobby.getSnapshot().phase).toBe("offline");
  expect(vi.getTimerCount()).toBe(0);
});

it("times out a silent initial connection even if a stray pong arrives", () => {
  lobby.connect("Alex", code);
  sockets[0].onmessage?.({ data: "pong" });
  vi.advanceTimersByTime(15_000);
  expect(lobby.getSnapshot()).toEqual({ phase: "offline", groups: [], error: "timeout" });
  expect(vi.getTimerCount()).toBe(0);
});

it("preserves the sidebar during a brief outage, clears voice access and never replays mutations", () => {
  const socket = join();
  lobby.create("Test");
  socket.onclose?.();
  expect(lobby.getSnapshot()).toEqual({ phase: "reconnecting", groups: [group], error: null });
  expect(lobby.voiceToken(group.id)).toBeUndefined();
  lobby.create("Other");
  lobby.remove(group.id);
  vi.advanceTimersByTime(500);
  const next = sockets[1];
  expect(next.protocols).toEqual(socket.protocols);
  next.emit({ type: "groups", groups: [] });
  expect(lobby.getSnapshot()).toEqual({ phase: "online", groups: [], error: null });
  expect(next.send).not.toHaveBeenCalled();
});

it("closes failed sends and stops after three consecutive unsuccessful retries", () => {
  const socket = join();
  socket.send.mockImplementationOnce(() => {
    throw new Error("offline");
  });
  lobby.remove(group.id);
  expect(socket.close).toHaveBeenCalledOnce();
  vi.runAllTimers();
  expect(sockets).toHaveLength(4);
  expect(lobby.getSnapshot()).toEqual({ phase: "offline", groups: [], error: "timeout" });
  expect(lobby.voiceToken(group.id)).toBeUndefined();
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
  expect(lobby.getSnapshot()).toEqual({ phase: "offline", groups: [], error: null });
});

it("cancels a pending connection and ignores events from a previous login", () => {
  lobby.connect("Alex", code);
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
