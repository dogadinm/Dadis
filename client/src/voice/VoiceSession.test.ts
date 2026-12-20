// @vitest-environment node
import { expect, it, vi } from "vitest";
import {
  VoiceError,
  VoiceSession,
  isMicEnabled,
  type RoomAccessProvider,
  type VoiceEngine,
  type VoiceEvents,
  type VoiceJoinOptions,
  type VoiceSnapshot,
} from "./index";

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const accessFor = (room: string, name: string) => ({
  room,
  name,
  url: "wss://media.test",
  token: "test",
});

function setup() {
  const request = vi.fn<RoomAccessProvider["request"]>(async (room, name) => accessFor(room, name));
  const connect = vi.fn<VoiceEngine["join"]>().mockResolvedValue(undefined);
  const createEngine = vi.fn((events: VoiceEvents) => {
    let micOn = false;
    let deafened = false;
    function publish(phase: VoiceSnapshot["phase"] = "connected") {
      events.onChange({
        phase,
        members: [{ id: "local", name: "Alex", isLocal: true, speaking: false, volume: 1, micOn }],
        deafened,
        playbackBlocked: false,
      });
    }
    return {
      publish,
      async join(url: string, token: string, options?: VoiceJoinOptions) {
        await connect(url, token, options);
        micOn = options?.micEnabled ?? true;
        publish();
      },
      leave: vi.fn(async () => {}),
      setMicEnabled: vi.fn(async (on: boolean) => {
        micOn = on;
        publish();
      }),
      setDeafened: vi.fn((on: boolean) => {
        deafened = on;
        publish();
      }),
      setUserVolume: vi.fn(),
      retryPlayback: vi.fn(async () => {}),
    };
  });
  const session = new VoiceSession({ createEngine, access: { request } });
  return { session, request, createEngine, connect };
}

it("publishes stable snapshots to subscribers and uses the identity returned by the provider", async () => {
  const { session, request, connect } = setup();
  const initial = session.getSnapshot();
  const listener = vi.fn();
  const unsubscribe = session.subscribe(listener);
  expect(session.getSnapshot()).toBe(initial);
  request.mockResolvedValueOnce(accessFor("lobby", "Alex"));
  expect(await session.join(" lobby ", " Alex ")).toBe(true);
  expect(connect).toHaveBeenCalledWith("wss://media.test", "test", { micEnabled: true });
  expect(listener).toHaveBeenCalled();
  expect(initial.phase).toBe("disconnected");
  expect(session.getSnapshot().call).toMatchObject({ room: "lobby", name: "Alex" });
  expect(session.getSnapshot().call).not.toHaveProperty("token");
  expect(session.getSnapshot().call).not.toHaveProperty("url");
  unsubscribe();
  listener.mockClear();
  await session.leave();
  expect(listener).not.toHaveBeenCalled();
});

it("honors the initial microphone choice throughout a pending join and audio recovery", async () => {
  const { session, connect, createEngine } = setup();
  const options = { micEnabled: false };
  const joining = session.join("lobby", "Alex", options);
  options.micEnabled = true;
  expect(await joining).toBe(true);
  expect(connect).toHaveBeenCalledWith("wss://media.test", "test", { micEnabled: false });
  const engine = createEngine.mock.results[0].value;
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
  await session.setDeafened(true);
  await session.setDeafened(false);
  await session.retryPlayback();
  expect(engine.setMicEnabled).not.toHaveBeenCalled();
  await session.setMicEnabled(true);
  expect(isMicEnabled(session.getSnapshot().call)).toBe(true);
});

it("aborts pending access and ignores a late grant after joining a different room", async () => {
  const { session, request, createEngine } = setup();
  const grant = pending<ReturnType<typeof accessFor>>();
  request.mockReturnValueOnce(grant.promise);
  const joining = session.join("old", "Alex");
  expect(session.getSnapshot().phase).toBe("connecting");
  expect(await session.join("duplicate", "Alex")).toBe(false);
  expect(request).toHaveBeenCalledOnce();
  await session.leave();
  expect(request.mock.calls[0][2].aborted).toBe(true);
  expect(createEngine).not.toHaveBeenCalled();

  await session.join("new", "Alex");
  grant.resolve(accessFor("old", "Alex"));
  expect(await joining).toBe(false);
  expect(createEngine).toHaveBeenCalledOnce();
  expect(session.getSnapshot()).toMatchObject({ call: { room: "new" }, error: null });
});

it("closes a pending engine once and ignores its late updates and disconnect", async () => {
  const { session, createEngine, connect } = setup();
  const connection = pending<void>();
  connect.mockReturnValueOnce(connection.promise);
  const joining = session.join("old", "Alex");
  await vi.waitFor(() => expect(connect).toHaveBeenCalledOnce());
  await Promise.all([session.leave(), session.leave()]);
  expect(createEngine.mock.results[0].value.leave).toHaveBeenCalledOnce();

  await session.join("new", "Alex");
  connection.resolve();
  expect(await joining).toBe(false);
  createEngine.mock.calls[0][0].onDisconnected();
  expect(session.getSnapshot()).toMatchObject({
    phase: "connected",
    call: { room: "new" },
    error: null,
  });
});

it("shares one cleanup when a subscriber calls leave during disconnection", async () => {
  const { session, createEngine } = setup();
  await session.join("lobby", "Alex");
  let nested: Promise<void> | undefined;
  const unsubscribe = session.subscribe(() => {
    if (session.getSnapshot().phase === "disconnecting") nested = session.leave();
  });
  const first = session.leave();
  expect(nested).toBe(first);
  await first;
  expect(createEngine.mock.results[0].value.leave).toHaveBeenCalledOnce();
  unsubscribe();
});

it("reports access errors without creating an engine and cleans up a failed connection", async () => {
  const { session, createEngine, request, connect } = setup();
  request.mockRejectedValueOnce(new VoiceError("accessDenied"));
  expect(await session.join("lobby", "Alex")).toBe(false);
  expect(session.getSnapshot().error?.kind).toBe("accessDenied");
  expect(createEngine).not.toHaveBeenCalled();

  connect.mockRejectedValueOnce(new VoiceError("microphone"));
  expect(await session.join("lobby", "Alex")).toBe(false);
  expect(createEngine.mock.results[0].value.leave).toHaveBeenCalledOnce();
  expect(session.getSnapshot()).toMatchObject({
    phase: "disconnected",
    call: null,
    error: { kind: "microphone" },
  });
  expect(await session.join("lobby", "Alex")).toBe(true);
  expect(session.getSnapshot().error).toBeNull();
});

it("follows engine reconnections and releases the active call on disconnection", async () => {
  const { session, createEngine } = setup();
  await session.join("lobby", "Alex");
  const engine = createEngine.mock.results[0].value;
  engine.publish("reconnecting");
  expect(session.getSnapshot().phase).toBe("reconnecting");
  engine.publish("connected");
  expect(session.getSnapshot().phase).toBe("connected");
  createEngine.mock.calls[0][0].onDisconnected();
  expect(session.getSnapshot()).toMatchObject({ phase: "disconnected", call: null, busy: false });
});

it("keeps the previous snapshot intact and restores playback on explicit unmute", async () => {
  const { session } = setup();
  await session.join("lobby", "Alex");
  await session.setDeafened(true);
  const muted = session.getSnapshot();
  await session.setMicEnabled(true);
  expect(isMicEnabled(muted.call)).toBe(false);
  expect(muted.call?.deafened).toBe(true);
  expect(isMicEnabled(session.getSnapshot().call)).toBe(true);
  expect(session.getSnapshot().call?.deafened).toBe(false);
});

it("clamps playback volume and ignores non-finite values", async () => {
  const { session, createEngine } = setup();
  await session.join("lobby", "Alex");
  session.setUserVolume("remote", -0.5);
  session.setUserVolume("remote", 1.5);
  session.setUserVolume("remote", Number.NaN);
  const engine = createEngine.mock.results[0].value;
  expect(engine.setUserVolume.mock.calls).toEqual([
    ["remote", 0],
    ["remote", 1],
  ]);
});

it("mutes before deafening and keeps the mic muted when restoring playback", async () => {
  const { session, createEngine } = setup();
  await session.join("lobby", "Alex");
  const engine = createEngine.mock.results[0].value;
  await session.setDeafened(true);
  expect(engine.setMicEnabled).toHaveBeenCalledWith(false);
  expect(engine.setMicEnabled).toHaveBeenCalledBefore(engine.setDeafened);
  expect(session.getSnapshot().call?.deafened).toBe(true);
  await session.setDeafened(false);
  expect(engine.setMicEnabled).toHaveBeenCalledOnce();
  expect(session.getSnapshot().call?.members[0].micOn).toBe(false);
});

it("keeps playback on if muting fails and allows retry", async () => {
  const { session, createEngine } = setup();
  await session.join("lobby", "Alex");
  const engine = createEngine.mock.results[0].value;
  engine.setMicEnabled.mockRejectedValueOnce(new VoiceError("microphone"));
  await session.setDeafened(true);
  expect(engine.setDeafened).not.toHaveBeenCalled();
  expect(session.getSnapshot()).toMatchObject({ busy: false, error: { kind: "microphone" } });
  await session.setDeafened(true);
  expect(session.getSnapshot()).toMatchObject({ call: { deafened: true }, error: null });
});

it("rejects overlapping mic actions and never finishes a deafen on a closed engine", async () => {
  const { session, createEngine } = setup();
  await session.join("lobby", "Alex");
  const engine = createEngine.mock.results[0].value;
  const mute = pending<void>();
  engine.setMicEnabled.mockReturnValueOnce(mute.promise);
  const first = session.setDeafened(true);
  expect(session.getSnapshot().busy).toBe(true);
  await session.setMicEnabled(false);
  expect(engine.setMicEnabled).toHaveBeenCalledOnce();
  await session.leave();
  mute.resolve();
  await first;
  expect(engine.setDeafened).not.toHaveBeenCalled();
  expect(session.getSnapshot()).toMatchObject({ phase: "disconnected", busy: false, error: null });
});
