import { afterEach, expect, it, vi } from "vitest";
import { VoiceSession } from "../../../../voice";
import type { RtcTransportEvents } from "./RtcTransport";
import { RtcVoiceEngine } from "./RtcVoiceEngine";

function setup() {
  vi.useFakeTimers();
  const raw = { enabled: true, readyState: "live", stop: vi.fn() };
  const getUserMedia = vi.fn(async () => ({ getAudioTracks: () => [raw], getTracks: () => [raw] }));
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  let offline = false;
  const createTransport = vi.fn((events: RtcTransportEvents) => ({
    events,
    connect: vi.fn(async () => {
      if (offline) throw new Error("offline");
      events.roster("me", [{ id: "me", name: "Alex", muted: true }]);
    }),
    replace: vi.fn(async () => {}),
    setMuted: vi.fn(),
    close: vi.fn(),
  }));
  const session = new VoiceSession({
    access: { request: async (room, name) => ({ room, name, url: "wss://example.test", token: "abc" }) },
    createEngine: (events) => new RtcVoiceEngine(events, createTransport),
  });
  const current = () => createTransport.mock.results.at(-1)!.value;
  return {
    session,
    raw,
    getUserMedia,
    createTransport,
    current,
    fail: () => {
      offline = true;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("releases push-to-talk on network loss and ignores callbacks from the old transport", async () => {
  const { session, raw, current, getUserMedia } = setup();
  expect(await session.join("Lobby", "Alex", { micEnabled: false })).toBe(true);
  expect(getUserMedia).not.toHaveBeenCalled();
  await session.setTalking(true);
  expect(raw.enabled).toBe(true);
  const old = current();
  old.events.disconnected();
  expect(session.getSnapshot().phase).toBe("reconnecting");
  expect(raw.enabled).toBe(false);
  await vi.advanceTimersByTimeAsync(500);
  expect(current()).not.toBe(old);
  expect(current().connect).toHaveBeenCalledWith("wss://example.test", "abc");
  expect(current().replace).toHaveBeenCalledWith(raw);
  expect(current().setMuted).toHaveBeenCalledWith(true);
  const connected = session.getSnapshot();
  expect(connected.phase).toBe("connected");
  old.events.roster("stale", []);
  old.events.disconnected();
  expect(session.getSnapshot()).toBe(connected);
  expect(getUserMedia).toHaveBeenCalledOnce();
  await session.setTalking(true);
  expect(raw.enabled).toBe(true);
  await session.leave();
  expect(raw.stop).toHaveBeenCalledOnce();
});

it("cancels retries when leaving and never opens a microphone for a listener", async () => {
  const { session, current, createTransport, getUserMedia } = setup();
  await session.join("Lobby", "Alex", { micEnabled: false });
  current().events.disconnected();
  await session.leave();
  await vi.runAllTimersAsync();
  expect(createTransport).toHaveBeenCalledOnce();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(session.getSnapshot().error).toBeNull();
});

it("stops the capture and reports disconnection after three failed retries", async () => {
  const { session, current, createTransport, raw, fail } = setup();
  await session.join("Lobby", "Alex");
  fail();
  current().events.disconnected();
  await vi.runAllTimersAsync();
  expect(createTransport).toHaveBeenCalledTimes(4);
  expect(raw.stop).toHaveBeenCalledOnce();
  expect(session.getSnapshot()).toMatchObject({
    phase: "disconnected",
    error: { kind: "disconnected" },
  });
});

it("preserves deafen and does not restore an open microphone after a reconnect", async () => {
  const { session, current, raw } = setup();
  await session.join("Lobby", "Alex");
  await session.setDeafened(true);
  current().events.disconnected();
  await vi.advanceTimersByTimeAsync(500);
  expect(raw.enabled).toBe(false);
  expect(session.getSnapshot().call).toMatchObject({ deafened: true, members: [{ micOn: false }] });
  await session.leave();
});
