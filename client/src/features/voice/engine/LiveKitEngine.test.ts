// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { LiveKitEngine } from "./LiveKitEngine";
import type { VoiceEvents } from "../../../voice";

class AudioTrack {
  element = document.createElement("audio");
  attach = () => this.element;
  detach = vi.fn();
  setVolume = vi.fn();
}

const Room = vi.hoisted(() => vi.fn());

vi.mock("livekit-client", () => ({
  Room,
  RemoteAudioTrack: AudioTrack,
  // Use SDK event names directly as keys in the fake room.
  RoomEvent: new Proxy({}, { get: (_, event) => event }),
}));

function setup() {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const track = { stop: vi.fn() };
  const mic = vi.fn(async () => ({ track }));
  const room = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    startAudio: vi.fn(),
    state: "connected",
    canPlaybackAudio: true,
    localParticipant: { identity: "me", isMicrophoneEnabled: true, setMicrophoneEnabled: mic },
    remoteParticipants: new Map(),
    on(event: string, handler: (...args: unknown[]) => void) {
      handlers.set(event, handler);
      return this;
    },
    emit(event: string, ...args: unknown[]) {
      handlers.get(event)?.(...args);
    },
  };
  Room.mockImplementation(function () {
    return room;
  });
  const onChange = vi.fn<VoiceEvents["onChange"]>();
  const onDisconnected = vi.fn();
  const engine = new LiveKitEngine({ onChange, onDisconnected });
  const join = () => engine.join("wss://media.test", "token");
  const snapshot = () => onChange.mock.lastCall?.[0];
  return { room, mic, track, engine, join, onChange, onDisconnected, snapshot };
}

it("cancels before the lazy SDK import completes", async () => {
  const { engine, join, room, mic, onChange } = setup();
  const joining = join();
  await engine.leave();
  await joining;
  expect(room.connect).not.toHaveBeenCalled();
  expect(mic).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});

it("stops a microphone granted after leaving during the permission prompt", async () => {
  const { engine, join, room, mic, track, onChange } = setup();
  let grant!: () => void;
  const permission = new Promise<void>((resolve) => {
    grant = resolve;
  });
  mic.mockImplementationOnce(async () => {
    await permission;
    return { track };
  });
  const joining = join();
  await vi.waitFor(() => expect(mic).toHaveBeenCalledWith(true));
  await engine.leave();
  grant();
  await joining;
  expect(room.disconnect).toHaveBeenCalledOnce();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(room.startAudio).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});

it("reports external microphone changes and reconnecting from the SDK", async () => {
  const { room, join, snapshot } = setup();
  await join();
  expect(snapshot()?.members[0].micOn).toBe(true);
  room.localParticipant.isMicrophoneEnabled = false;
  room.emit("TrackMuted");
  expect(snapshot()?.members[0].micOn).toBe(false);
  room.state = "reconnecting";
  room.emit("ConnectionStateChanged");
  expect(snapshot()?.phase).toBe("reconnecting");
  room.state = "connected";
  room.emit("ConnectionStateChanged");
  expect(snapshot()?.phase).toBe("connected");
});

it("reports disconnection once and ignores late events", async () => {
  const { room, join, onChange, onDisconnected } = setup();
  await join();
  onChange.mockClear();
  room.emit("Disconnected");
  room.emit("TrackMuted");
  room.emit("ActiveSpeakersChanged");
  room.emit("Disconnected");
  expect(onDisconnected).toHaveBeenCalledOnce();
  expect(onChange).not.toHaveBeenCalled();
});

it("keeps the call open when playback is blocked and retries without reopening the mic", async () => {
  const { room, join, engine, mic, snapshot } = setup();
  const denied = new DOMException("Autoplay blocked", "NotAllowedError");
  room.canPlaybackAudio = false;
  room.startAudio.mockRejectedValueOnce(denied).mockRejectedValueOnce(denied);
  await join();
  expect(snapshot()).toMatchObject({ phase: "connected", playbackBlocked: true });
  await expect(engine.retryPlayback()).rejects.toMatchObject({ kind: "playback", cause: denied });
  room.canPlaybackAudio = true;
  await engine.retryPlayback();
  expect(snapshot()?.playbackBlocked).toBe(false);
  expect(room.startAudio).toHaveBeenCalledTimes(3);
  expect(mic).toHaveBeenCalledOnce();
  expect(room.disconnect).not.toHaveBeenCalled();
});

it("restores individual volume and releases remote players on leave", async () => {
  const { room, join, engine, onDisconnected } = setup();
  await join();
  const remote = { identity: "friend" };
  const audio = new AudioTrack();
  room.emit("TrackSubscribed", audio, {}, remote);
  expect(audio.element.isConnected).toBe(true);
  engine.setUserVolume(remote.identity, 0.35);
  expect(audio.setVolume).toHaveBeenLastCalledWith(0.35);
  engine.setDeafened(true);
  expect(audio.setVolume).toHaveBeenLastCalledWith(0);
  engine.setDeafened(false);
  expect(audio.setVolume).toHaveBeenLastCalledWith(0.35);

  await engine.leave();
  expect(audio.detach).toHaveBeenCalledWith(audio.element);
  room.emit("TrackSubscribed", audio, {}, remote);
  room.emit("Disconnected");
  expect(audio.element.isConnected).toBe(false);
  expect(onDisconnected).not.toHaveBeenCalled();
});
