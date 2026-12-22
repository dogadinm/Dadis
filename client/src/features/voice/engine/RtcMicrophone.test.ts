import { afterEach, expect, it, vi } from "vitest";
import { RtcMicrophone } from "./RtcMicrophone";

function audioTrack() {
  return {
    enabled: true,
    readyState: "live",
    onended: null as (() => void) | null,
    stop: vi.fn(),
  };
}

function stream(track = audioTrack()) {
  return { getAudioTracks: () => [track], getTracks: () => [track] };
}

function setup() {
  const raw = audioTrack();
  const getUserMedia = vi.fn(async () => stream(raw));
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  const replace = vi.fn<(track: MediaStreamTrack | null) => Promise<void>>().mockResolvedValue();
  const change = vi.fn();
  const error = vi.fn();
  const mic = new RtcMicrophone(replace, change, error);
  return { mic, raw, getUserMedia, replace, change, error };
}

function mockGate() {
  const output = audioTrack();
  const port = {
    postMessage: vi.fn(),
    close: vi.fn(),
    onmessage: null as ((event: { data: boolean }) => void) | null,
  };
  const gate = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    port,
    onprocessorerror: null as (() => void) | null,
  };
  const addModule = vi.fn(async () => {});
  const close = vi.fn(async () => {});
  vi.stubGlobal("MediaStream", class {});
  vi.stubGlobal("AudioContext", function () {
    return {
      close,
      audioWorklet: { addModule },
      createMediaStreamSource: () => ({ connect: () => gate, disconnect: vi.fn() }),
      createMediaStreamDestination: () => ({ stream: stream(output) }),
    };
  });
  vi.stubGlobal("AudioWorkletNode", function () {
    return gate;
  });
  return { gate, port, output, close, addModule };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("defers capture on a muted join and reuses a disabled sender for push-to-talk", async () => {
  const { mic, raw, getUserMedia, replace } = setup();
  await mic.setInput("headset");
  await mic.setMicEnabled(false);
  await Promise.all([mic.setTalkHeld(true), mic.setTalkHeld(false)]);
  expect(getUserMedia).not.toHaveBeenCalled();

  replace.mockImplementationOnce(async (track) => {
    expect(track).toBe(raw);
    expect(track?.enabled).toBe(false);
  });
  await mic.setTalkHeld(true);
  expect(getUserMedia).toHaveBeenCalledWith({
    audio: expect.objectContaining({ deviceId: { exact: "headset" } }),
    video: false,
  });
  expect(mic.enabled).toBe(true);
  expect(mic.voiceActive).toBeUndefined();
  const release = mic.setTalkHeld(false);
  expect(raw.enabled).toBe(false);
  await release;
  await mic.setTalkHeld(true);
  expect(raw.enabled).toBe(true);
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledOnce();
  mic.close();
  expect(raw.stop).toHaveBeenCalledOnce();
});

it.each(["close", "release"])("stops a late permission grant after %s", async (action) => {
  const { mic, raw, getUserMedia, replace } = setup();
  let grant!: () => void;
  getUserMedia.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        grant = () => resolve(stream(raw));
      }),
  );
  const press = mic.setTalkHeld(true);
  await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
  if (action === "close") mic.close();
  else await mic.setTalkHeld(false);
  grant();
  await press;
  expect(raw.stop).toHaveBeenCalledOnce();
  expect(replace).not.toHaveBeenCalled();
  expect(mic.enabled).toBe(false);
});

it("cuts off a pending replacement immediately, then accepts a fresh press", async () => {
  const { mic, raw, getUserMedia, replace } = setup();
  let acknowledge!: () => void;
  replace.mockReturnValueOnce(
    new Promise((resolve) => {
      acknowledge = resolve;
    }),
  );
  const press = mic.setTalkHeld(true);
  await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
  await mic.setTalkHeld(false);
  expect(raw.enabled).toBe(false);
  expect(raw.stop).toHaveBeenCalledOnce();
  const fresh = audioTrack();
  getUserMedia.mockResolvedValueOnce(stream(fresh));
  const next = mic.setTalkHeld(true);
  acknowledge();
  await Promise.all([press, next]);
  expect(mic.track).toBe(fresh);
  expect(fresh.enabled).toBe(true);
  expect(raw.enabled).toBe(false);
  mic.close();
});

it("keeps a working device on switch failure and cleans up old tracks on success", async () => {
  const { mic, raw, getUserMedia, replace, error } = setup();
  await mic.setMicEnabled(true);
  const oldEnded = raw.onended!;
  const rejected = audioTrack();
  getUserMedia.mockResolvedValueOnce(stream(rejected));
  replace.mockRejectedValueOnce(new Error("Cannot replace"));
  await expect(mic.setInput("other")).rejects.toMatchObject({ kind: "devices" });
  expect(rejected.stop).toHaveBeenCalledOnce();
  expect(mic.track).toBe(raw);
  expect(raw.enabled).toBe(true);

  const next = audioTrack();
  getUserMedia.mockResolvedValueOnce(stream(next));
  await mic.setInput("other");
  expect(raw.stop).toHaveBeenCalledOnce();
  oldEnded();
  expect(error).not.toHaveBeenCalled();
  expect(mic.track).toBe(next);
  next.onended!();
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ kind: "microphone" }));
  expect(mic.enabled).toBe(false);
});

it("only publishes processed audio, updates sensitivity in place and silences a failed gate", async () => {
  const { mic, raw, getUserMedia, replace, error } = setup();
  const { gate, port, output, close } = mockGate();
  await mic.setVoiceActivation(-35);
  await mic.setTalkHeld(true);
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(mic.voiceActive).toBe(false);
  await mic.setMicEnabled(true);
  expect(replace).toHaveBeenCalledExactlyOnceWith(output);
  expect(mic.track).toBe(output);
  expect(mic.enabled).toBe(true);
  port.onmessage!({ data: true });
  expect(mic.voiceActive).toBe(true);
  await mic.setVoiceActivation(-100);
  expect(port.postMessage).toHaveBeenLastCalledWith({ thresholdDb: -60, enabled: true });
  expect(mic.voiceActive).toBe(false);
  await mic.setMicEnabled(false);
  expect(raw.enabled).toBe(false);
  expect(output.enabled).toBe(false);
  await mic.setMicEnabled(true);
  expect(getUserMedia).toHaveBeenCalledOnce();
  gate.onprocessorerror!();
  expect(mic.enabled).toBe(false);
  expect(raw.stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ kind: "activation" }));
  expect(replace).toHaveBeenCalledOnce();
});

it("stops open audio synchronously and never falls back to raw audio on gate failure", async () => {
  const { mic, raw, getUserMedia, replace } = setup();
  const { addModule, close } = mockGate();
  await mic.setMicEnabled(true);
  const next = audioTrack();
  getUserMedia.mockResolvedValueOnce(stream(next));
  addModule.mockRejectedValueOnce(new Error("Worklet unavailable"));
  const enable = mic.setVoiceActivation(-38);
  expect(raw.enabled).toBe(false);
  await expect(enable).rejects.toMatchObject({ kind: "activation" });
  expect(mic.enabled).toBe(false);
  expect(mic.voiceActive).toBeUndefined();
  expect(next.stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledExactlyOnceWith(raw);
});

it("releases the microphone and its audio context if the call closes during worklet loading", async () => {
  const { mic, raw, replace, error } = setup();
  const { addModule, close } = mockGate();
  let loaded!: () => void;
  addModule.mockReturnValueOnce(
    new Promise((resolve) => {
      loaded = resolve;
    }),
  );
  await mic.setVoiceActivation(-40);
  const enabling = mic.setMicEnabled(true);
  await vi.waitFor(() => expect(addModule).toHaveBeenCalledOnce());
  mic.close();
  expect(raw.stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  loaded();
  await enabling;
  expect(replace).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  expect(raw.stop).toHaveBeenCalledOnce();
});

it("delays changing a muted device until unmute and uses the system default without constraints", async () => {
  const { mic, raw, getUserMedia } = setup();
  await mic.setInput("headset");
  await mic.setMicEnabled(true);
  await mic.setMicEnabled(false);
  await mic.setInput("");
  expect(raw.stop).toHaveBeenCalledOnce();
  expect(getUserMedia).toHaveBeenCalledOnce();
  const next = audioTrack();
  getUserMedia.mockResolvedValueOnce(stream(next));
  await mic.setMicEnabled(true);
  expect(getUserMedia).toHaveBeenLastCalledWith({
    audio: expect.not.objectContaining({ deviceId: expect.anything() }),
    video: false,
  });
  expect(mic.track).toBe(next);
  mic.close();
});

it("requires a fresh unmute when leaving voice activation", async () => {
  const { mic, raw, getUserMedia, replace } = setup();
  const { output, close } = mockGate();
  await mic.setVoiceActivation(-40);
  await mic.setMicEnabled(true);
  await mic.setVoiceActivation(null);
  expect(mic.enabled).toBe(false);
  expect(mic.voiceActive).toBeUndefined();
  expect(raw.stop).toHaveBeenCalledOnce();
  expect(output.stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledExactlyOnceWith(output);
});
