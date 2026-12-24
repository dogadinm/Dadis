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
    let phase: VoiceSnapshot["phase"] = "connected";
    function publish(next = phase) {
      phase = next;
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
      setTalkHeld: vi.fn(async (held: boolean) => {
        micOn = held;
        publish();
      }),
      setVoiceActivation: vi
        .fn<NonNullable<VoiceEngine["setVoiceActivation"]>>()
        .mockResolvedValue(undefined),
      setDevices: vi.fn<NonNullable<VoiceEngine["setDevices"]>>().mockResolvedValue(undefined),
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

async function joinMuted() {
  const { session, createEngine } = setup();
  await session.join("lobby", "Alex", { micEnabled: false });
  return { session, engine: createEngine.mock.results[0].value };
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

it("preserves route, activation threshold and mute through a pending join and audio recovery", async () => {
  const { session, connect, createEngine } = setup();
  const options = {
    micEnabled: false,
    voiceThresholdDb: -42,
    devices: { inputId: "usb", outputId: "headphones" },
  };
  const joining = session.join("lobby", "Alex", options);
  options.micEnabled = true;
  options.voiceThresholdDb = -15;
  options.devices.inputId = "other";
  expect(await joining).toBe(true);
  expect(connect).toHaveBeenCalledWith("wss://media.test", "test", {
    micEnabled: false,
    voiceThresholdDb: -42,
    devices: { inputId: "usb", outputId: "headphones" },
  });
  expect(session.getSnapshot().call).not.toHaveProperty("devices");
  const engine = createEngine.mock.results[0].value;
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
  await session.setDeafened(true);
  await session.setDeafened(false);
  await session.retryPlayback();
  expect(engine.setMicEnabled).not.toHaveBeenCalled();
  await session.setMicEnabled(true);
  expect(isMicEnabled(session.getSnapshot().call)).toBe(true);
});

it("refuses an unsupported activation mode before microphone capture", async () => {
  const { request, createEngine, connect } = setup();
  const session = new VoiceSession({
    access: { request },
    createEngine: (events) => ({ ...createEngine(events), setVoiceActivation: undefined }),
  });
  expect(await session.join("lobby", "Alex", { micEnabled: true, voiceThresholdDb: -40 })).toBe(false);
  expect(connect).not.toHaveBeenCalled();
  expect(createEngine.mock.results[0].value.leave).toHaveBeenCalledOnce();
  expect(session.getSnapshot()).toMatchObject({ phase: "disconnected", error: { kind: "activation" } });
  expect(await session.join("lobby", "Alex", { micEnabled: false })).toBe(true);
  expect(await session.setVoiceActivation(-40)).toBe(false);
  expect(session.getSnapshot()).toMatchObject({ phase: "connected", error: { kind: "activation" } });
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
});

it("mutes an armed mic before disabling activation even when the signal is below threshold", async () => {
  const { session, createEngine } = setup();
  await session.join("lobby", "Alex", { micEnabled: true, voiceThresholdDb: -38 });
  const engine = createEngine.mock.results[0].value;
  const events = createEngine.mock.calls[0][0];
  events.onChange({ ...session.getSnapshot().call!, phase: "connected", voiceActive: false });
  expect(session.getSnapshot().call?.voiceActive).toBe(false);
  expect(isMicEnabled(session.getSnapshot().call)).toBe(true);
  expect(await session.setVoiceActivation(null)).toBe(true);
  expect(engine.setMicEnabled).toHaveBeenCalledExactlyOnceWith(false);
  expect(engine.setMicEnabled).toHaveBeenCalledBefore(engine.setVoiceActivation);
  expect(engine.setVoiceActivation).toHaveBeenCalledExactlyOnceWith(null);
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
});

it("keeps activation in place when the engine fails to confirm mute", async () => {
  const { session, createEngine } = setup();
  await session.join("lobby", "Alex", { micEnabled: true, voiceThresholdDb: -38 });
  const engine = createEngine.mock.results[0].value;
  engine.setMicEnabled.mockResolvedValueOnce(undefined);
  expect(await session.setVoiceActivation(null)).toBe(false);
  expect(engine.setVoiceActivation).not.toHaveBeenCalled();
  expect(session.getSnapshot()).toMatchObject({ busy: false, error: { kind: "microphone" } });
  expect(await session.setVoiceActivation(null)).toBe(true);
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
});

it("releases push-to-talk before changing sensitivity and never starts capture", async () => {
  const { session, engine } = await joinMuted();
  await session.setTalking(true);
  engine.setTalkHeld.mockClear();
  expect(await session.setVoiceActivation(-45)).toBe(true);
  expect(engine.setTalkHeld).toHaveBeenCalledExactlyOnceWith(false);
  expect(engine.setTalkHeld).toHaveBeenCalledBefore(engine.setVoiceActivation);
  expect(engine.setVoiceActivation).toHaveBeenCalledExactlyOnceWith(-45);
  await session.setDeafened(true);
  expect(await session.setVoiceActivation(-30)).toBe(true);
  expect(session.getSnapshot().call?.deafened).toBe(true);
  expect(engine.setMicEnabled).not.toHaveBeenCalled();
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
});

it("reports an activation failure and accepts a retry without unmuting", async () => {
  const { session, engine } = await joinMuted();
  const cause = new Error("Processor unavailable");
  engine.setVoiceActivation.mockRejectedValueOnce(cause);
  expect(await session.setVoiceActivation(-35)).toBe(false);
  expect(session.getSnapshot().error?.kind).toBe("activation");
  expect(session.getSnapshot().error?.cause).toBe(cause);
  expect(await session.setVoiceActivation(-35)).toBe(true);
  expect(session.getSnapshot()).toMatchObject({ phase: "connected", busy: false, error: null });
  expect(engine.setMicEnabled).not.toHaveBeenCalled();
});

it("blocks overlapping controls and discards a late activation result after leaving", async () => {
  const { session, engine } = await joinMuted();
  engine.publish("reconnecting");
  expect(await session.setVoiceActivation(-42)).toBe(false);
  engine.publish("connected");
  const applied = pending<void>();
  engine.setVoiceActivation.mockReturnValueOnce(applied.promise);
  const setting = session.setVoiceActivation(-30);
  expect(session.getSnapshot().busy).toBe(true);
  expect(await session.setVoiceActivation(null)).toBe(false);
  await session.setMicEnabled(true);
  expect(engine.setMicEnabled).not.toHaveBeenCalled();
  expect(engine.setVoiceActivation).toHaveBeenCalledExactlyOnceWith(-30);
  await session.leave();
  applied.resolve();
  expect(await setting).toBe(false);
  expect(session.getSnapshot()).toMatchObject({ phase: "disconnected", busy: false, error: null });
});

it("keeps a processor error reported while another control finishes successfully", async () => {
  const { session, createEngine } = setup();
  await session.join("lobby", "Alex", { micEnabled: false, voiceThresholdDb: -38 });
  const playback = pending<void>();
  createEngine.mock.results[0].value.retryPlayback.mockReturnValueOnce(playback.promise);
  const retry = session.retryPlayback();
  const failure = new VoiceError("activation");
  createEngine.mock.calls[0][0].onError?.(failure);
  expect(session.getSnapshot().busy).toBe(true);
  playback.resolve();
  await retry;
  expect(session.getSnapshot().busy).toBe(false);
  expect(session.getSnapshot().error).toBe(failure);
  session.clearError();
  expect(session.getSnapshot().error).toBeNull();
});

it("shows asynchronous voice errors only for the current engine", async () => {
  const { session, createEngine } = setup();
  await session.join("old", "Alex", { micEnabled: false, voiceThresholdDb: -38 });
  const events = createEngine.mock.calls[0][0];
  const error = new VoiceError("activation");
  events.onError?.(error);
  expect(session.getSnapshot().error).toBe(error);
  expect(session.getSnapshot().phase).toBe("connected");
  await session.leave();
  await session.join("new", "Alex");
  events.onError?.(error);
  expect(session.getSnapshot()).toMatchObject({ call: { room: "new" }, error: null });
});

it("releases push-to-talk on reconnect and requires a fresh press after recovery", async () => {
  const { session, engine } = await joinMuted();
  await session.setTalking(true);
  await session.setTalking(true);
  expect(isMicEnabled(session.getSnapshot().call)).toBe(true);
  engine.publish("reconnecting");
  await session.setTalking(true);
  expect(session.getSnapshot().phase).toBe("reconnecting");
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
  engine.publish("connected");
  await session.setTalking(false);
  expect(engine.setTalkHeld.mock.calls).toEqual([[true], [false]]);
  await session.setTalking(true);
  expect(isMicEnabled(session.getSnapshot().call)).toBe(true);
});

it("releases push-to-talk before deafening and ignores presses until playback is restored", async () => {
  const { session, engine } = await joinMuted();
  await session.setTalking(true);
  engine.setTalkHeld.mockClear();
  await session.setDeafened(true);
  await session.setTalking(true);
  await session.setDeafened(false);
  expect(engine.setTalkHeld).toHaveBeenCalledExactlyOnceWith(false);
  expect(engine.setTalkHeld).toHaveBeenCalledBefore(engine.setDeafened);
  expect(engine.setMicEnabled).not.toHaveBeenCalled();
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
});

it("allows release but blocks new presses during a pending playback action", async () => {
  const { session, engine } = await joinMuted();
  const playback = pending<void>();
  engine.retryPlayback.mockReturnValueOnce(playback.promise);
  await session.setTalking(true);
  const retry = session.retryPlayback();
  await session.setTalking(false);
  await session.setTalking(true);
  expect(session.getSnapshot().busy).toBe(true);
  expect(engine.setTalkHeld.mock.calls).toEqual([[true], [false]]);
  playback.resolve();
  await retry;
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
});

it("allows retry after a failed press and disconnects if release fails", async () => {
  const { session, engine } = await joinMuted();
  engine.setTalkHeld.mockRejectedValueOnce(new Error("No microphone"));
  await session.setTalking(true);
  expect(session.getSnapshot()).toMatchObject({ phase: "connected", error: { kind: "microphone" } });
  await session.setTalking(true);
  expect(session.getSnapshot().error).toBeNull();
  expect(isMicEnabled(session.getSnapshot().call)).toBe(true);
  engine.setTalkHeld.mockRejectedValueOnce(new Error("Cannot mute"));
  expect(await session.setDevices({ inputId: "usb", outputId: "" })).toBe(false);
  expect(engine.setDevices).not.toHaveBeenCalled();
  expect(engine.leave).toHaveBeenCalledOnce();
  expect(session.getSnapshot()).toMatchObject({
    phase: "disconnected",
    error: { kind: "microphone" },
    busy: false,
    call: null,
  });
});

it("ignores an obsolete press failure after releasing and pressing again", async () => {
  const { session, engine } = await joinMuted();
  const permission = pending<void>();
  engine.setTalkHeld.mockImplementationOnce(async () => {
    await permission.promise;
    throw new Error("Old permission request failed");
  });
  const first = session.setTalking(true);
  await session.setTalking(false);
  await session.setTalking(true);
  permission.resolve();
  await first;
  expect(session.getSnapshot().error).toBeNull();
  await session.setTalking(false);
  expect(engine.setTalkHeld.mock.calls).toEqual([[true], [false], [true], [false]]);
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
});

it("snapshots the requested route before releasing push-to-talk and keeps the mic muted", async () => {
  const { session, engine } = await joinMuted();
  await session.setTalking(true);
  engine.setTalkHeld.mockClear();
  const devices = { inputId: "usb", outputId: "headphones" };
  const switching = session.setDevices(devices);
  devices.outputId = "other";
  expect(await switching).toBe(true);
  expect(engine.setTalkHeld).toHaveBeenCalledExactlyOnceWith(false);
  expect(engine.setTalkHeld).toHaveBeenCalledBefore(engine.setDevices);
  expect(engine.setDevices).toHaveBeenCalledExactlyOnceWith({ inputId: "usb", outputId: "headphones" });
  expect(engine.setMicEnabled).not.toHaveBeenCalled();
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
});

it("reports device errors without leaving or unmuting and permits retry", async () => {
  const { session, engine } = await joinMuted();
  const devices = { inputId: "usb", outputId: "" };
  engine.setDevices.mockRejectedValueOnce(new Error("Device disconnected"));
  expect(await session.setDevices(devices)).toBe(false);
  expect(session.getSnapshot()).toMatchObject({
    phase: "connected",
    busy: false,
    error: { kind: "devices" },
  });
  expect(await session.setDevices(devices)).toBe(true);
  expect(session.getSnapshot().error).toBeNull();
  expect(isMicEnabled(session.getSnapshot().call)).toBe(false);
  expect(engine.setMicEnabled).not.toHaveBeenCalled();
});

it("rejects overlapping device changes and ignores completion after leave", async () => {
  const { session, engine } = await joinMuted();
  const switched = pending<void>();
  engine.setDevices.mockReturnValueOnce(switched.promise);
  const switching = session.setDevices({ inputId: "usb", outputId: "" });
  expect(session.getSnapshot().busy).toBe(true);
  expect(await session.setDevices({ inputId: "other", outputId: "" })).toBe(false);
  expect(engine.setDevices).toHaveBeenCalledOnce();
  await session.leave();
  switched.resolve();
  expect(await switching).toBe(false);
  expect(session.getSnapshot()).toMatchObject({ phase: "disconnected", busy: false, error: null });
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
  session.setUserVolume("remote", 2.5);
  session.setUserVolume("remote", Number.NaN);
  const engine = createEngine.mock.results[0].value;
  expect(engine.setUserVolume.mock.calls).toEqual([
    ["remote", 0],
    ["remote", 1.5],
    ["remote", 2],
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

it("passes the access code only to the access provider", async () => {
  const { session, request, connect } = setup();
  expect(await session.join("lobby", "Alex", { micEnabled: false, accessCode: "private" })).toBe(true);
  expect(request).toHaveBeenCalledWith("lobby", "Alex", expect.any(AbortSignal), "private");
  expect(connect).toHaveBeenCalledWith("wss://media.test", "test", { micEnabled: false });
  expect(JSON.stringify(session.getSnapshot())).not.toContain("private");
});
