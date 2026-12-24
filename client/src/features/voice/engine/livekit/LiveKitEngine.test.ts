// @vitest-environment jsdom
import type { Room as LiveKitRoom } from "livekit-client";
import { expect, it, vi } from "vitest";
import { LiveKitEngine } from "./LiveKitEngine";
import type { VoiceEvents } from "../../../../voice";
import type { ConnectionMonitor } from "../../../diagnostics/Diagnostics";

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
  const mic = vi.fn(async (enabled: boolean) => {
    room.localParticipant.isMicrophoneEnabled = enabled;
    return { track };
  });
  const room = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    switchActiveDevice: vi.fn<LiveKitRoom["switchActiveDevice"]>().mockResolvedValue(true),
    startAudio: vi.fn(),
    state: "connected",
    canPlaybackAudio: true,
    localParticipant: { identity: "me", isMicrophoneEnabled: false, setMicrophoneEnabled: mic },
    remoteParticipants: new Map(),
    engine: { pcManager: undefined as unknown },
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
  const volumes = new Map<string, number>();
  const monitor = { peer: vi.fn<ConnectionMonitor["peer"]>() };
  const engine = new LiveKitEngine(
    { onChange, onDisconnected },
    {
      loadVolume: (person) => volumes.get(person) ?? 1,
      saveVolume: (person, volume) => volumes.set(person, volume),
    },
    monitor,
  );
  const join = () => engine.join("wss://media.test", "token");
  const snapshot = () => onChange.mock.lastCall?.[0];
  return { room, mic, track, engine, join, onChange, onDisconnected, snapshot, monitor };
}

it("reports every connection once, also after the SDK has replaced them", async () => {
  const { room, join, monitor } = setup();
  const stats = new Map([["T1", {}]]);
  const peer = (state: string) => ({
    getConnectionState: () => state,
    getStats: vi.fn(async () => stats),
  });
  await join();
  room.engine.pcManager = { publisher: peer("closed"), subscriber: peer("connected") };
  room.emit("ConnectionStateChanged");
  room.emit("ConnectionStateChanged");
  expect(monitor.peer).toHaveBeenCalledTimes(2);
  const [[first], [second]] = monitor.peer.mock.calls;
  expect(first.connectionState).toBe("closed");
  expect(second.connectionState).toBe("connected");
  expect(await second.getStats()).toBe(stats);

  // Some rooms use one connection for both directions.
  room.engine.pcManager = { publisher: peer("new") };
  room.emit("ConnectionStateChanged");
  expect(monitor.peer).toHaveBeenCalledTimes(3);
});

it("cancels before the lazy SDK import completes", async () => {
  const { engine, join, room, mic, onChange } = setup();
  const joining = join();
  await engine.leave();
  await joining;
  expect(room.connect).not.toHaveBeenCalled();
  expect(mic).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});

it("starts playback without touching the microphone until an explicit unmute", async () => {
  const { engine, room, mic, snapshot } = setup();
  await engine.join("wss://media.test", "token", { micEnabled: false });
  expect(room.startAudio).toHaveBeenCalledOnce();
  expect(mic).not.toHaveBeenCalled();
  expect(snapshot()?.members[0].micOn).toBe(false);

  await engine.setMicEnabled(true);
  expect(mic).toHaveBeenCalledExactlyOnceWith(true);
  expect(snapshot()?.members[0].micOn).toBe(true);
});

it("routes audio before connecting and defers listen-only capture until unmute", async () => {
  const { engine, room, mic } = setup();
  const devices = { inputId: "usb", outputId: "headphones" };
  await engine.join("wss://media.test", "token", { micEnabled: false, devices });
  expect(room.switchActiveDevice.mock.calls).toEqual([
    ["audiooutput", "headphones"],
    ["audioinput", "usb"],
  ]);
  expect(room.switchActiveDevice.mock.invocationCallOrder[1]).toBeLessThan(
    room.connect.mock.invocationCallOrder[0],
  );
  await engine.setDevices({ ...devices, inputId: "line-in" });
  expect(room.switchActiveDevice).toHaveBeenLastCalledWith("audioinput", "line-in");
  expect(mic).not.toHaveBeenCalled();
  await engine.setMicEnabled(true);
  expect(mic).toHaveBeenCalledExactlyOnceWith(true);
});

it("keeps a muted mic off and skips default output on browsers without sink selection", async () => {
  const { engine, room, mic, snapshot } = setup();
  const defaults = { inputId: "", outputId: "" };
  await engine.join("wss://media.test", "token", { micEnabled: true, devices: defaults });
  expect(room.switchActiveDevice).not.toHaveBeenCalled();
  await engine.setMicEnabled(false);
  mic.mockClear();
  const devices = { ...defaults, inputId: "usb" };
  await engine.setDevices(devices);
  await engine.setDevices(devices);
  // The actual ID can differ from "default" for a successful system-device fallback.
  room.switchActiveDevice.mockResolvedValueOnce(false);
  await engine.setDevices(defaults);
  expect(room.switchActiveDevice.mock.calls).toEqual([
    ["audioinput", "usb"],
    ["audioinput", "default", false],
  ]);
  expect(mic).not.toHaveBeenCalled();
  expect(snapshot()?.members[0].micOn).toBe(false);
});

it("reports an unavailable output before connecting even if rollback fails", async () => {
  const { engine, room, mic } = setup();
  const failure = new Error("Output selection unavailable");
  room.switchActiveDevice.mockRejectedValueOnce(failure).mockRejectedValueOnce(new Error());
  const devices = { inputId: "usb", outputId: "headphones" };
  await expect(
    engine.join("wss://media.test", "token", { micEnabled: true, devices }),
  ).rejects.toMatchObject({
    kind: "devices",
    cause: failure,
  });
  expect(room.connect).not.toHaveBeenCalled();
  expect(mic).not.toHaveBeenCalled();
});

it("restores both devices after a partial switch and allows retry", async () => {
  const { engine, room, join, mic } = setup();
  await join();
  const devices = { inputId: "usb", outputId: "headphones" };
  const failure = new DOMException("Device disconnected", "NotFoundError");
  room.switchActiveDevice.mockResolvedValueOnce(true).mockRejectedValueOnce(failure);
  await expect(engine.setDevices(devices)).rejects.toMatchObject({ kind: "devices", cause: failure });
  expect(room.switchActiveDevice.mock.calls).toEqual([
    ["audiooutput", "headphones"],
    ["audioinput", "usb"],
    ["audiooutput", ""],
    ["audioinput", "default", false],
  ]);
  room.switchActiveDevice.mockClear();
  await engine.setDevices(devices);
  expect(room.switchActiveDevice).toHaveBeenCalledTimes(2);
  expect(mic).toHaveBeenCalledOnce();
});

it("rejects a mismatched explicit input and restores the previous selection", async () => {
  const { engine, room, join } = setup();
  await join();
  await engine.setDevices({ inputId: "usb", outputId: "" });
  room.switchActiveDevice.mockResolvedValueOnce(false);
  await expect(engine.setDevices({ inputId: "missing", outputId: "" })).rejects.toMatchObject({
    kind: "devices",
  });
  expect(room.switchActiveDevice).toHaveBeenLastCalledWith("audioinput", "usb");
});

it("stops a pending device change on leave before touching the microphone", async () => {
  const { engine, room, mic } = setup();
  await engine.join("wss://media.test", "token", { micEnabled: false });
  const switching = engine.setDevices({ inputId: "usb", outputId: "headphones" });
  await engine.leave();
  await switching;
  expect(room.switchActiveDevice).toHaveBeenCalledExactlyOnceWith("audiooutput", "headphones");
  expect(mic).not.toHaveBeenCalled();
});

it("shows a remote microphone first published after a listen-only join", async () => {
  const { room, join, snapshot } = setup();
  const remote = { identity: "friend", isMicrophoneEnabled: false };
  room.remoteParticipants.set(remote.identity, remote);
  await join();
  expect(snapshot()?.members[1].micOn).toBe(false);
  remote.isMicrophoneEnabled = true;
  room.emit("TrackPublished");
  expect(snapshot()?.members[1].micOn).toBe(true);
  remote.isMicrophoneEnabled = false;
  room.emit("TrackUnpublished");
  expect(snapshot()?.members[1].micOn).toBe(false);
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

it("does not take a microphone removed by the SDK for a muted one", async () => {
  const { room, join, onChange, onDisconnected, snapshot } = setup();
  await join();
  onChange.mockClear();
  // This is how the SDK closes a call that the server has ended.
  room.localParticipant.isMicrophoneEnabled = false;
  room.emit("LocalTrackUnpublished");
  room.state = "disconnected";
  room.emit("ConnectionStateChanged");
  room.emit("Disconnected");
  expect(onDisconnected).toHaveBeenCalledOnce();
  expect(snapshot()).toBeUndefined();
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

it("remembers the volume of a person, not of a connection", async () => {
  const { room, join, engine, snapshot } = setup();
  await join();
  const enter = (identity: string) => {
    const audio = new AudioTrack();
    const participant = { identity, name: "Вася" };
    room.remoteParticipants.set(identity, participant);
    room.emit("TrackSubscribed", audio, {}, participant);
    return { audio, participant };
  };
  const first = enter("person-1#aaaaaa");
  const second = enter("person-1#bbbbbb");
  const other = enter("person-2#cccccc");
  engine.setUserVolume("person-1#aaaaaa", 0.4);
  expect(second.audio.setVolume).toHaveBeenLastCalledWith(0.4);
  expect(other.audio.setVolume).toHaveBeenLastCalledWith(1);

  room.remoteParticipants.clear();
  room.emit("ParticipantDisconnected", first.participant);
  const again = enter("person-1#dddddd");
  expect(again.audio.setVolume).toHaveBeenLastCalledWith(0.4);
  expect(snapshot()?.members.at(-1)?.volume).toBe(0.4);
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
