import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DadisTransport } from "./DadisTransport";
import type { Command, Member } from "./protocol";

const url = "wss://example.test/v1/voice?room=Games&name=Lee";
const token = "v1.123.secret";
const me: Member = { id: "local", name: "Lee", muted: true, ready: false };
const alex = { ...me, id: "a", ready: true };
const sam = { ...alex, id: "b" };

function audioTrack() {
  return { kind: "audio", stop: vi.fn() } as unknown as MediaStreamTrack;
}

let initialIce = "complete";
let socket: Socket;
class Socket {
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    socket = this;
  }
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  commands: Command[] = [];
  close = vi.fn();
  send = vi.fn((data: string) => {
    if (data !== "ping") this.commands.push(JSON.parse(data));
  });

  emit(event: unknown) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }

  roster(...members: Member[]) {
    this.emit({ type: "members", members: [me, ...members] });
  }
}

const peers: Peer[] = [];
class Peer extends EventTarget {
  constructor(readonly options: RTCConfiguration) {
    super();
    peers.push(this);
  }
  connectionState = "connected";
  iceGatheringState = initialIce;
  localDescription?: RTCSessionDescriptionInit;
  onconnectionstatechange?: () => void;
  ontrack?: (event: { track: MediaStreamTrack; transceiver: { mid: string } }) => void;

  sender = { replaceTrack: vi.fn(async (_track: MediaStreamTrack | null) => {}) };
  addTransceiver = vi.fn(() => ({ mid: "0", sender: this.sender }));
  createOffer = vi.fn(async () => ({ type: "offer", sdp: "offer" }));
  createAnswer = vi.fn(async () => ({ type: "answer", sdp: "answer" }));
  setLocalDescription = vi.fn(async (description: RTCSessionDescriptionInit) => {
    this.localDescription = description;
  });
  setRemoteDescription = vi.fn(async ({ type, sdp }: RTCSessionDescriptionInit) => {
    // Browsers can fire track before setRemoteDescription resolves.
    if (type === "offer" && sdp) this.deliver(sdp);
  });
  close = vi.fn();

  change(state: string) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
    this.dispatchEvent(new Event("connectionstatechange"));
  }

  deliver(mid: string) {
    const track = audioTrack();
    this.ontrack?.({ track, transceiver: { mid } });
    return track;
  }
}

const tick = () => vi.advanceTimersByTimeAsync(0);
const events = { roster: vi.fn(), track: vi.fn(), disconnected: vi.fn() };
let transport: DadisTransport;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("RTCPeerConnection", Peer);
  transport = new DadisTransport(events, { iceServers: [] });
});

afterEach(() => {
  transport.close();
  peers.length = 0;
  initialIce = "complete";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function join(...members: Member[]) {
  const opening = transport.connect(url, token);
  socket.emit({ type: "welcome", id: me.id });
  socket.roster(...members);
  await opening;
  await tick();
}

describe("DadisTransport", () => {
  it("joins without capturing or publishing audio and keeps invitations out of the URL", async () => {
    const connected = vi.fn();
    const opening = transport.connect(url, token).then(connected);
    expect(socket.url).toBe(url);
    expect(socket.protocols).toEqual(["dadis.v1", token]);
    socket.emit({ type: "welcome", id: me.id });
    await tick();
    expect(connected).not.toHaveBeenCalled();
    socket.roster();
    await opening;
    await transport.replace(null);
    expect(events.roster).toHaveBeenCalledWith(me.id, [me]);
    expect(peers).toHaveLength(0);
    expect(socket.commands).toEqual([]);
  });

  it.each([
    ["ws://127.0.0.1:8787", []],
    ["ws://localhost:8787", []],
    [url, [{ urls: "stun:stun.cloudflare.com:3478" }]],
  ] as const)("selects default ICE servers for %s", async (endpoint, iceServers) => {
    transport = new DadisTransport(events);
    const opening = transport.connect(endpoint, token);
    socket.emit({ type: "welcome", id: me.id });
    socket.roster(alex);
    await opening;
    await tick();
    socket.emit({ type: "offer", id: "a", mid: "0", sdp: "0" });
    await tick();
    expect(peers[0].options.iceServers).toEqual(iceServers);
    socket.emit({ type: "error", code: "media_error" });
    await tick();
    expect(events.disconnected).toHaveBeenCalledOnce();
  });

  it("publishes once, waits for connectivity before ready, and switches tracks in place", async () => {
    await join();
    const track = audioTrack();
    transport.setMuted(false);
    const publishing = transport.replace(track);
    await tick();
    const [tx] = peers;
    expect(tx.options.iceServers).toEqual([]);
    expect(tx.addTransceiver).toHaveBeenCalledWith(track, { direction: "sendonly" });
    expect(socket.commands).toEqual([{ type: "publish", mid: "0", sdp: "offer" }]);
    tx.change("connecting");
    socket.emit({ type: "published", sdp: "answer" });
    await tick();
    expect(tx.setRemoteDescription).toHaveBeenCalledWith({ type: "answer", sdp: "answer" });
    expect(socket.commands).toHaveLength(1);
    tx.change("connected");
    await publishing;
    expect(socket.commands.slice(1)).toEqual([{ type: "ready" }, { type: "mute", muted: false }]);
    transport.setMuted(true);
    await transport.replace(null);
    const next = audioTrack();
    await transport.replace(next);
    expect(tx.sender.replaceTrack.mock.calls).toEqual([[null], [next]]);
    expect(tx.addTransceiver).toHaveBeenCalledTimes(1);
    expect(socket.commands.at(-1)).toEqual({ type: "mute", muted: true });
  });

  it("queues subscriptions despite interleaved rosters and binds audio by mid, not name", async () => {
    await join(alex, sam);
    socket.roster(alex, sam);
    const publishing = transport.replace(audioTrack());
    await tick();
    expect(socket.commands).toEqual([{ type: "subscribe", id: "a" }]);
    socket.emit({ type: "offer", id: "a", mid: "1", sdp: "1" });
    await tick();
    const [rx] = peers;
    expect(events.track).toHaveBeenCalledWith("a", expect.anything());
    const first = events.track.mock.calls[0][1];
    expect(socket.commands.slice(1)).toEqual([{ type: "answer", sdp: "answer" }]);
    socket.emit({ type: "subscribed" });
    await tick();
    expect(socket.commands.at(-1)).toEqual({ type: "subscribe", id: "b" });
    socket.emit({ type: "offer", id: "b", mid: "2", sdp: "2" });
    await tick();
    expect(events.track).toHaveBeenLastCalledWith("b", expect.anything());
    expect(peers).toHaveLength(1);
    socket.roster(sam);
    expect(first.stop).toHaveBeenCalledOnce();
    expect(rx.deliver("1").stop).toHaveBeenCalledOnce();
    expect(events.track).toHaveBeenCalledTimes(2);
    socket.emit({ type: "subscribed" });
    await tick();
    expect(socket.commands.at(-1)).toMatchObject({ type: "publish" });
    socket.emit({ type: "published", sdp: "answer" });
    await publishing;
    expect(peers).toHaveLength(2);
    transport.close();
    for (const peer of peers) expect(peer.close).toHaveBeenCalledOnce();
  });

  it("skips a departed publisher and discards queued subscriptions that are no longer relevant", async () => {
    await join(alex, sam);
    socket.roster();
    socket.emit({ type: "error", code: "unavailable" });
    await tick();
    expect(socket.commands).toEqual([{ type: "subscribe", id: "a" }]);
    expect(events.disconnected).not.toHaveBeenCalled();
  });

  it("cancels a pending SDP operation and all queued work on leave", async () => {
    let finish!: () => void;
    await join(alex);
    socket.emit({ type: "offer", id: "a", mid: "0", sdp: "0" });
    await tick();
    socket.emit({ type: "subscribed" });
    await tick();
    const [rx] = peers;
    rx.setRemoteDescription.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    socket.roster(alex, sam);
    const publishing = transport.replace(audioTrack());
    await tick();
    socket.emit({ type: "offer", id: "b", mid: "1", sdp: "1" });
    await tick();
    transport.close();
    await expect(publishing).rejects.toMatchObject({ kind: "disconnected" });
    finish();
    await tick();
    expect(socket.commands.at(-1)).toEqual({ type: "subscribe", id: "b" });
    expect(rx.createAnswer).toHaveBeenCalledOnce();
    expect(socket.close).toHaveBeenCalledOnce();
    expect(events.disconnected).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects a stalled handshake without requesting a reconnect", async () => {
    const result = expect(transport.connect(url, token)).rejects.toMatchObject({ kind: "connection" });
    await vi.advanceTimersByTimeAsync(60_000);
    await result;
    expect(socket.close).toHaveBeenCalledOnce();
    expect(events.disconnected).not.toHaveBeenCalled();
  });

  it("reports a stalled negotiation once and rejects the pending operation", async () => {
    await join();
    const result = expect(transport.replace(audioTrack())).rejects.toMatchObject({ kind: "connection" });
    await vi.advanceTimersByTimeAsync(60_000);
    await result;
    expect(events.disconnected).toHaveBeenCalledOnce();
    expect(peers[0].close).toHaveBeenCalledOnce();
  });

  it("rejects malformed or out-of-order room events", async () => {
    const opening = transport.connect(url, token);
    socket.roster();
    await expect(opening).rejects.toMatchObject({ kind: "invalidResponse" });
    expect(socket.close).toHaveBeenCalledOnce();
    expect(events.roster).not.toHaveBeenCalled();
  });

  it("sends the final local description only after ICE gathering completes", async () => {
    await join();
    initialIce = "gathering";
    const publishing = transport.replace(audioTrack());
    await tick();
    const [tx] = peers;
    expect(socket.commands).toEqual([]);
    tx.localDescription = { type: "offer", sdp: "with-candidates" };
    tx.iceGatheringState = "complete";
    tx.dispatchEvent(new Event("icegatheringstatechange"));
    await tick();
    expect(socket.commands).toEqual([{ type: "publish", mid: "0", sdp: "with-candidates" }]);
    socket.emit({ type: "published", sdp: "answer" });
    await publishing;
  });

  it("reports the latest mute setting after the current subscription is acknowledged", async () => {
    await join();
    transport.setMuted(false);
    const publishing = transport.replace(audioTrack());
    await tick();
    socket.emit({ type: "published", sdp: "answer" });
    await publishing;
    socket.roster(alex);
    await tick();
    transport.setMuted(true);
    socket.emit({ type: "offer", id: "a", mid: "1", sdp: "1" });
    await tick();
    expect(socket.commands.at(-1)).toEqual({ type: "answer", sdp: "answer" });
    expect(socket.commands).not.toContainEqual({ type: "mute", muted: true });
    socket.emit({ type: "subscribed" });
    await tick();
    expect(socket.commands.at(-1)).toEqual({ type: "mute", muted: true });
  });

  it("accepts text pongs and detects a silent WebSocket", async () => {
    await join();
    await vi.advanceTimersByTimeAsync(25_000);
    expect(socket.send).toHaveBeenLastCalledWith("ping");
    socket.onmessage?.({ data: "pong" });
    await vi.advanceTimersByTimeAsync(25_000);
    expect(events.disconnected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(25_000);
    expect(events.disconnected).toHaveBeenCalledOnce();
    expect(socket.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("allows transient network drops and closes a failed peer", async () => {
    await join(alex);
    socket.emit({ type: "offer", id: "a", mid: "0", sdp: "0" });
    await tick();
    socket.emit({ type: "subscribed" });
    await tick();
    const [rx] = peers;
    rx.change("disconnected");
    rx.change("connected");
    await vi.advanceTimersByTimeAsync(21_000);
    expect(events.disconnected).not.toHaveBeenCalled();
    rx.change("failed");
    expect(events.disconnected).toHaveBeenCalledOnce();
    expect(socket.close).toHaveBeenCalledOnce();
  });
});
