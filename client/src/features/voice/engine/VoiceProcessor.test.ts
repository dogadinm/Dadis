import type { AudioProcessorOptions } from "livekit-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VoiceProcessor } from "./VoiceProcessor";

function graph() {
  const track = { stop: vi.fn() };
  const processed = { readyState: "live", enabled: true, stop: vi.fn() };
  const source = { connect: vi.fn((node: AudioNode) => node), disconnect: vi.fn() };
  const port = {
    onmessage: null as ((event: { data: boolean }) => void) | null,
    postMessage: vi.fn(),
    close: vi.fn(),
  };
  const gate = {
    port,
    onprocessorerror: null as (() => void) | null,
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const output = {
    channelCount: 2,
    stream: { getAudioTracks: () => [processed], getTracks: () => [processed] },
  };
  const addModule = vi.fn(async () => {});
  const context = {
    gate,
    audioWorklet: { addModule },
    createMediaStreamSource: vi.fn(() => source),
    createMediaStreamDestination: vi.fn(() => output),
    close: vi.fn(),
  };
  const options = { audioContext: context, track } as unknown as AudioProcessorOptions;
  return { options, track, processed, source, port, gate, output, context, addModule };
}

beforeEach(() => {
  vi.stubGlobal("MediaStream", class {});
  vi.stubGlobal("AudioWorkletNode", function (context: ReturnType<typeof graph>["context"]) {
    return context.gate;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup() {
  const change = vi.fn();
  const fail = vi.fn();
  const processor = new VoiceProcessor(-38, change, fail);
  return { processor, change, fail, ...graph() };
}

it("starts closed and reports only changes while the microphone is armed", async () => {
  const { processor, options, source, gate, port, output, processed, change } = setup();
  await processor.init(options);
  expect(source.connect).toHaveBeenCalledExactlyOnceWith(gate);
  expect(gate.connect).toHaveBeenCalledExactlyOnceWith(output);
  expect(processor.processedTrack).toBe(processed);
  expect(processed.enabled).toBe(false);
  port.onmessage!({ data: true });
  expect(change).not.toHaveBeenCalled();

  processor.setEnabled(true);
  expect(port.postMessage).toHaveBeenLastCalledWith({ enabled: true, thresholdDb: -38 });
  port.onmessage!({ data: true });
  port.onmessage!({ data: true });
  expect(processor.active).toBe(true);
  expect(change).toHaveBeenCalledOnce();
  processor.setThreshold(-25);
  expect(port.postMessage).toHaveBeenLastCalledWith({ enabled: true, thresholdDb: -25 });
  expect(processor.active).toBe(false);

  port.onmessage!({ data: true });
  processor.setEnabled(false);
  expect(processed.enabled).toBe(false);
  port.onmessage!({ data: true });
  expect(processor.active).toBe(false);
  expect(change).toHaveBeenCalledTimes(4);
  await processor.destroy();
});

it("silences the output before notifying the caller of a worklet failure", async () => {
  const { processor, options, processed, gate, port, fail } = setup();
  await processor.init(options);
  processor.setEnabled(true);
  port.onmessage!({ data: true });
  fail.mockImplementation(() => {
    expect(processed.enabled).toBe(false);
    expect(processor.active).toBe(false);
  });
  gate.onprocessorerror!();
  expect(fail).toHaveBeenCalledOnce();
  expect(processor.failed).toBe(true);
  await processor.destroy();
});

it("moves to a new device without accepting callbacks from the old graph", async () => {
  const { processor, options, track, processed, source, port, gate, context, fail } = setup();
  await processor.init(options);
  processor.setThreshold(-44);
  processor.setEnabled(true);
  const oldMessage = port.onmessage!;
  const oldError = gate.onprocessorerror!;
  const next = graph();
  const swap = processor.restart(next.options);
  expect(processed.enabled).toBe(false);
  expect(processor.processedTrack).toBe(processed);
  await swap;

  expect(processor.processedTrack).toBe(next.processed);
  expect(next.processed.enabled).toBe(true);
  expect(next.port.postMessage).toHaveBeenLastCalledWith({ enabled: true, thresholdDb: -44 });
  oldMessage({ data: true });
  oldError();
  expect(processor.active).toBe(false);
  expect(fail).not.toHaveBeenCalled();
  expect(source.disconnect).toHaveBeenCalledOnce();
  expect(gate.disconnect).toHaveBeenCalledOnce();
  expect(port.close).toHaveBeenCalledOnce();
  expect(processed.stop).toHaveBeenCalledOnce();
  expect(track.stop).not.toHaveBeenCalled();
  expect(context.close).not.toHaveBeenCalled();

  next.port.onmessage!({ data: true });
  expect(processor.active).toBe(true);
  await processor.destroy();
  await processor.destroy();
  expect(processor.active).toBe(false);
  expect(next.processed.stop).toHaveBeenCalledOnce();
  expect(next.port.onmessage).toBeNull();
  expect(next.gate.onprocessorerror).toBeNull();
  expect(next.port.close).toHaveBeenCalledOnce();
});

it("keeps a silent output after a failed restart instead of exposing the raw mic", async () => {
  const { processor, options, processed, port } = setup();
  await processor.init(options);
  processor.setEnabled(true);
  port.onmessage!({ data: true });
  const next = graph();
  next.addModule.mockRejectedValueOnce(new Error("Cannot load worklet"));
  await expect(processor.restart(next.options)).rejects.toThrow("Cannot load worklet");
  expect(processor.active).toBe(false);
  expect(processor.failed).toBe(true);
  processor.setThreshold(-40);
  expect(processor.processedTrack).toBe(processed);
  expect(processed.enabled).toBe(false);
  await processor.restart(next.options);
  expect(processor.failed).toBe(false);
  expect(processor.processedTrack).toBe(next.processed);
  await processor.destroy();
});

it("cancels a pending restart on destroy without creating new nodes or disposing twice", async () => {
  const { processor, options, processed, port } = setup();
  await processor.init(options);
  processor.setEnabled(true);
  const next = graph();
  let resolve!: () => void;
  next.addModule.mockReturnValueOnce(
    new Promise<void>((done) => {
      resolve = done;
    }),
  );
  const pending = processor.restart(next.options);
  await processor.destroy();
  resolve();
  await expect(pending).rejects.toThrow();
  expect(next.context.createMediaStreamSource).not.toHaveBeenCalled();
  expect(next.context.createMediaStreamDestination).not.toHaveBeenCalled();
  expect(processed.stop).toHaveBeenCalledOnce();
  expect(port.close).toHaveBeenCalledOnce();
});

it("stops the generated track if the worklet constructor throws", async () => {
  const { processor, options, processed, track } = setup();
  vi.stubGlobal("AudioWorkletNode", function () {
    throw new Error("Missing processor");
  });
  await expect(processor.init(options)).rejects.toThrow("Missing processor");
  expect(processor.processedTrack).toBeUndefined();
  expect(processed.stop).toHaveBeenCalledOnce();
  expect(track.stop).not.toHaveBeenCalled();
});

it("disposes an invalid output without adopting or stopping the SDK input", async () => {
  const { processor, options, processed, port, track, context } = setup();
  processed.readyState = "ended";
  await expect(processor.init(options)).rejects.toThrow();
  expect(processor.processedTrack).toBeUndefined();
  expect(processed.stop).toHaveBeenCalledOnce();
  expect(port.close).toHaveBeenCalledOnce();
  expect(track.stop).not.toHaveBeenCalled();
  expect(context.close).not.toHaveBeenCalled();
});
