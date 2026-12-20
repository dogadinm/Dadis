import { afterEach, expect, it, vi } from "vitest";
import { BrowserAudioDevices } from "./BrowserAudioDevices";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  vi.useFakeTimers();
  const controller = new AbortController();
  const track = Object.assign(new EventTarget(), { readyState: "live", stop: vi.fn() });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const mediaDevices = Object.assign(new EventTarget(), {
    enumerateDevices: vi.fn(async () => [
      { kind: "audioinput", deviceId: "", label: "" },
      { kind: "audiooutput", deviceId: "default", label: "Default" },
      { kind: "audioinput", deviceId: "mic", label: "USB" },
      { kind: "videoinput", deviceId: "cam", label: "Camera" },
      { kind: "audiooutput", deviceId: "out", label: "Speakers" },
    ]),
    getUserMedia: vi.fn(async () => stream),
  });
  vi.stubGlobal("navigator", { mediaDevices });

  const analyser = {
    fftSize: 4,
    getFloatTimeDomainData: (data: Float32Array) => data.set([0, 0.5, 0, -0.5]),
  };
  const source = { connect: vi.fn() };
  const gain = {
    gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
    connect: vi.fn(),
  };
  const tone = {
    connect: () => gain,
    start: vi.fn(),
    stop: vi.fn(),
    frequency: { value: 0 },
    onended: () => {},
  };
  const output = { stream };
  const context = {
    resume: vi.fn(),
    close: vi.fn(),
    currentTime: 0,
    destination: {},
    createMediaStreamSource: () => source,
    createAnalyser: () => analyser,
    createOscillator: () => tone,
    createGain: () => gain,
    createMediaStreamDestination: () => output,
  };
  const createContext = vi.fn(function () {
    return context;
  });
  vi.stubGlobal("AudioContext", createContext);
  const player = { play: vi.fn(), pause: vi.fn(), setSinkId: vi.fn(), srcObject: null };
  vi.stubGlobal(
    "Audio",
    vi.fn(function () {
      return player;
    }),
  );
  vi.stubGlobal("HTMLMediaElement", { prototype: player });

  return {
    devices: new BrowserAudioDevices(),
    controller,
    mediaDevices,
    track,
    stream,
    analyser,
    source,
    context,
    createContext,
    player,
    gain,
    tone,
    output,
  };
}

it("lists audio hardware and unsubscribes from changes without opening a microphone", async () => {
  const { devices, mediaDevices } = setup();
  expect(await devices.list()).toEqual({
    inputs: [{ id: "mic", label: "USB" }],
    outputs: [{ id: "out", label: "Speakers" }],
  });
  expect(devices.supportsOutput).toBe(true);
  const changed = vi.fn();
  const unwatch = devices.watch(changed);
  mediaDevices.dispatchEvent(new Event("devicechange"));
  unwatch();
  mediaDevices.dispatchEvent(new Event("devicechange"));
  expect(changed).toHaveBeenCalledOnce();
  expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
});

it("measures RMS locally, stops on abort and never monitors the mic through speakers", async () => {
  const { devices, controller, mediaDevices, track, analyser, source, context } = setup();
  const level = vi.fn();
  await devices.monitor("mic", controller.signal, level);
  expect(mediaDevices.getUserMedia).toHaveBeenCalledWith({
    audio: { deviceId: { exact: "mic" } },
    video: false,
  });
  expect(source.connect).toHaveBeenCalledExactlyOnceWith(analyser);
  vi.advanceTimersByTime(50);
  expect(level.mock.calls[0][0]).toBeCloseTo(Math.sqrt(0.125));
  controller.abort();
  vi.advanceTimersByTime(500);
  expect(level).toHaveBeenCalledOnce();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(context.close).toHaveBeenCalledOnce();
});

it("stops a late microphone grant before constructing a Web Audio graph", async () => {
  const { devices, controller, createContext, track } = setup();
  const pending = devices.monitor("", controller.signal, vi.fn());
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(createContext).not.toHaveBeenCalled();
  expect(track.stop).toHaveBeenCalledOnce();
});

it("releases capture if the audio graph cannot start", async () => {
  const { devices, controller, context, track } = setup();
  context.resume.mockRejectedValueOnce(new Error("blocked"));
  await expect(devices.monitor("", controller.signal, vi.fn())).rejects.toThrow("blocked");
  expect(track.stop).toHaveBeenCalledOnce();
  expect(context.close).toHaveBeenCalledOnce();
});

it("resets the meter and notifies the view when a track ends unexpectedly", async () => {
  const { devices, controller, track, context } = setup();
  const ended = vi.fn();
  const level = vi.fn();
  await devices.monitor("", controller.signal, level, ended);
  track.dispatchEvent(new Event("ended"));
  controller.abort();
  vi.advanceTimersByTime(100);
  expect(level).toHaveBeenCalledExactlyOnceWith(0);
  expect(ended).toHaveBeenCalledOnce();
  expect(context.close).toHaveBeenCalledOnce();
});

it("plays a short tone through the selected output and releases it on completion", async () => {
  const { devices, controller, mediaDevices, player, tone, gain, output, context, track } = setup();
  const pending = devices.playTest("out", controller.signal);
  await vi.advanceTimersByTimeAsync(0);
  expect(player.setSinkId).toHaveBeenCalledExactlyOnceWith("out");
  expect(player.play).toHaveBeenCalledOnce();
  expect(gain.connect).toHaveBeenCalledExactlyOnceWith(output);
  expect(tone.stop).toHaveBeenCalledExactlyOnceWith(0.4);
  tone.onended();
  await pending;
  expect(context.close).toHaveBeenCalledOnce();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(player.srcObject).toBeNull();
  expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
});

it("does not play on the default output if selecting the requested output fails", async () => {
  const { devices, controller, player, tone, context } = setup();
  player.setSinkId.mockRejectedValueOnce(new Error("missing"));
  await expect(devices.playTest("out", controller.signal)).rejects.toThrow("missing");
  expect(tone.start).not.toHaveBeenCalled();
  expect(context.close).toHaveBeenCalledOnce();
});

it("immediately cancels the default test tone when settings close", async () => {
  const { devices, controller, tone, context, gain } = setup();
  const pending = devices.playTest("", controller.signal);
  await vi.advanceTimersByTimeAsync(0);
  expect(tone.start).toHaveBeenCalledOnce();
  expect(gain.connect).toHaveBeenCalledWith(context.destination);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(context.close).toHaveBeenCalledOnce();
});
