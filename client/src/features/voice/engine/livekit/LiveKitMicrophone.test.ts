import type { LocalParticipant } from "livekit-client";
import { expect, it, vi } from "vitest";
import { LiveKitMicrophone } from "./LiveKitMicrophone";
import type { VoiceProcessor } from "../activation/VoiceProcessor";

function setup() {
  let gate: VoiceProcessor | undefined;
  const publications = new Map();
  const track = {
    kind: "audio",
    isMuted: false,
    getProcessor: () => gate,
    setProcessor: vi.fn(async (processor: VoiceProcessor) => {
      processor.processedTrack = { readyState: "live" } as MediaStreamTrack;
      gate = processor;
    }),
    stopProcessor: vi.fn(async () => {
      await gate?.destroy();
      gate = undefined;
    }),
    stop: vi.fn(),
    mute: vi.fn(async () => {
      track.isMuted = true;
    }),
    unmute: vi.fn(async () => {
      track.isMuted = false;
    }),
  };
  const publishTrack = vi.fn(async () => {
    publications.set("mic", { source: "microphone", audioTrack: track });
  });
  const participant = {
    audioTrackPublications: publications,
    createTracks: vi.fn(async () => [track]),
    publishTrack,
    setMicrophoneEnabled: vi.fn(async (value: boolean) => {
      if (!publications.size && value) await publishTrack();
      track.isMuted = !value;
      return { track };
    }),
    get isMicrophoneEnabled() {
      return publications.size > 0 && !track.isMuted;
    },
  };
  const mic = new LiveKitMicrophone(participant as unknown as LocalParticipant, vi.fn(), vi.fn());
  return { mic, participant, track };
}

it("attaches the gate before publication and keeps one capture across threshold and mute changes", async () => {
  const { mic, participant, track } = setup();
  await mic.setVoiceActivation(-38);
  expect(participant.createTracks).not.toHaveBeenCalled();
  await mic.setMicEnabled(true);
  expect(track.setProcessor.mock.invocationCallOrder[0]).toBeLessThan(
    participant.publishTrack.mock.invocationCallOrder[0],
  );
  const processor = track.getProcessor()!;
  const sensitivity = vi.spyOn(processor, "setThreshold");
  await mic.setVoiceActivation(-47);
  expect(sensitivity).toHaveBeenCalledWith(-47);
  await mic.setMicEnabled(false);
  await mic.setVoiceActivation(-60);
  expect(track.isMuted).toBe(true);
  await mic.setMicEnabled(true);
  expect(track.unmute).toHaveBeenCalledOnce();
  expect(participant.createTracks).toHaveBeenCalledOnce();
  expect(track.setProcessor).toHaveBeenCalledOnce();
  expect(participant.publishTrack).toHaveBeenCalledOnce();
});

it("never publishes an unprocessed microphone if the worklet fails", async () => {
  const { mic, participant, track } = setup();
  await mic.setVoiceActivation(-35);
  track.setProcessor.mockRejectedValueOnce(new Error("Missing worklet"));
  await expect(mic.setMicEnabled(true)).rejects.toMatchObject({ kind: "activation" });
  expect(participant.publishTrack).not.toHaveBeenCalled();
  expect(track.stop).toHaveBeenCalled();
  expect(participant.setMicrophoneEnabled).not.toHaveBeenCalled();
});

it("does not restore open capture after removing activation or failing to install it", async () => {
  const { mic, participant, track } = setup();
  await mic.setMicEnabled(true);
  await mic.setVoiceActivation(-40);
  expect(track.mute.mock.invocationCallOrder[0]).toBeLessThan(
    track.setProcessor.mock.invocationCallOrder[0],
  );
  expect(participant.isMicrophoneEnabled).toBe(true);
  await mic.setVoiceActivation(null);
  expect(track.stopProcessor).toHaveBeenCalledOnce();
  expect(participant.isMicrophoneEnabled).toBe(false);
  await mic.setMicEnabled(true);
  track.setProcessor.mockRejectedValueOnce(new Error("Missing worklet"));
  await expect(mic.setVoiceActivation(-40)).rejects.toMatchObject({ kind: "activation" });
  expect(participant.isMicrophoneEnabled).toBe(false);
});

it("stops a late microphone grant on leave before processing or publication", async () => {
  const { mic, participant, track } = setup();
  await mic.setVoiceActivation(-38);
  const enabling = mic.setMicEnabled(true);
  mic.close();
  await enabling;
  expect(track.stop).toHaveBeenCalledOnce();
  expect(track.setProcessor).not.toHaveBeenCalled();
  expect(participant.publishTrack).not.toHaveBeenCalled();
});
