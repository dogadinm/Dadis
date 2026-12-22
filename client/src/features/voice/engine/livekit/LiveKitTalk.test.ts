import type { LocalParticipant } from "livekit-client";
import { expect, it, vi } from "vitest";
import { LiveKitTalk } from "./LiveKitTalk";

function pending() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function microphone() {
  const track = {
    mediaStreamTrack: { enabled: true },
    mute: vi.fn(async () => {
      track.mediaStreamTrack.enabled = false;
    }),
    unmute: vi.fn(async () => {
      track.mediaStreamTrack.enabled = true;
    }),
    stop: vi.fn(),
  };
  return track;
}

function setup() {
  const track = microphone();
  const audioTrackPublications = new Map();
  const createTracks = vi.fn(async () => [track]);
  const publishTrack = vi.fn(async (audioTrack: typeof track) => {
    audioTrackPublications.set("mic", { source: "microphone", audioTrack });
  });
  const participant = { createTracks, publishTrack, audioTrackPublications };
  const talk = new LiveKitTalk(participant as unknown as LocalParticipant);
  return { talk, track, createTracks, publishTrack };
}

it("does not capture for a press released before capture starts", async () => {
  const { talk, createTracks } = setup();
  await Promise.all([talk.setHeld(true), talk.setHeld(false)]);
  expect(createTracks).not.toHaveBeenCalled();
});

it.each(["release", "close"])("stops a late microphone grant after %s", async (action) => {
  const { talk, track, createTracks, publishTrack } = setup();
  const permission = pending();
  createTracks.mockImplementationOnce(async () => {
    await permission.promise;
    return [track];
  });
  const press = talk.setHeld(true);
  await vi.waitFor(() =>
    expect(createTracks).toHaveBeenCalledExactlyOnceWith({ audio: true, video: false }),
  );
  if (action === "close") talk.close();
  else await talk.setHeld(false);
  permission.resolve();
  await press;
  expect(track.stop).toHaveBeenCalledOnce();
  expect(publishTrack).not.toHaveBeenCalled();
  expect(track.unmute).not.toHaveBeenCalled();
});

it("publishes muted and never unmutes a press released before acknowledgement", async () => {
  const { talk, track, publishTrack } = setup();
  const acknowledgement = pending();
  publishTrack.mockImplementationOnce(() => acknowledgement.promise);
  const press = talk.setHeld(true);
  await vi.waitFor(() => expect(publishTrack).toHaveBeenCalledWith(track));
  expect(track.mediaStreamTrack.enabled).toBe(false);
  const release = talk.setHeld(false);
  acknowledgement.resolve();
  await Promise.all([press, release]);
  expect(track.unmute).not.toHaveBeenCalled();
  expect(track.mediaStreamTrack.enabled).toBe(false);
});

it("cuts off immediately and reuses the publication for the newest press only", async () => {
  const { talk, track, createTracks, publishTrack } = setup();
  await talk.setHeld(true);
  expect(track.mediaStreamTrack.enabled).toBe(true);
  const release = talk.setHeld(false);
  expect(track.mediaStreamTrack.enabled).toBe(false);
  await Promise.all([release, talk.setHeld(true), talk.setHeld(false), talk.setHeld(true)]);
  expect(createTracks).toHaveBeenCalledOnce();
  expect(publishTrack).toHaveBeenCalledOnce();
  expect(track.unmute).toHaveBeenCalledTimes(2);
  expect(track.mediaStreamTrack.enabled).toBe(true);
  talk.close();
  expect(track.mediaStreamTrack.enabled).toBe(false);
  await talk.setHeld(true);
  expect(track.unmute).toHaveBeenCalledTimes(2);
});

it.each(["release", "close"])("silences a device replaced during unmute after %s", async (action) => {
  const { talk, track } = setup();
  const replacement = pending();
  track.unmute.mockImplementationOnce(async () => {
    await replacement.promise;
    track.mediaStreamTrack = { enabled: true };
  });
  const press = talk.setHeld(true);
  await vi.waitFor(() => expect(track.unmute).toHaveBeenCalledOnce());
  const end = action === "close" ? talk.close() : talk.setHeld(false);
  replacement.resolve();
  await Promise.all([press, end]);
  expect(track.mediaStreamTrack.enabled).toBe(false);
  if (action === "close") expect(track.stop).toHaveBeenCalledOnce();
});

it("stops a track on close without waiting for a stalled publication", async () => {
  const { talk, track, publishTrack } = setup();
  const ack = pending();
  publishTrack.mockImplementationOnce(() => ack.promise);
  const press = talk.setHeld(true);
  await vi.waitFor(() => expect(publishTrack).toHaveBeenCalledOnce());
  talk.close();
  expect(track.stop).toHaveBeenCalledOnce();
  ack.resolve();
  await press;
  expect(track.unmute).not.toHaveBeenCalled();
});

it("cuts off a partially enabled track when unmuting and recovery both fail", async () => {
  const { talk, track } = setup();
  await talk.setHeld(true);
  await talk.setHeld(false);
  track.unmute.mockImplementationOnce(async () => {
    track.mediaStreamTrack.enabled = true;
    throw new Error("Unmute failed");
  });
  track.mute.mockRejectedValueOnce(new Error("Cannot mute"));
  await expect(talk.setHeld(true)).rejects.toThrow("Unmute failed");
  expect(track.mediaStreamTrack.enabled).toBe(false);
  expect(track.stop).toHaveBeenCalledOnce();
});

it("stops a rejected publication and accepts a fresh press", async () => {
  const { talk, track, createTracks, publishTrack } = setup();
  const failure = new Error("Publish rejected");
  publishTrack.mockRejectedValueOnce(failure);
  await expect(talk.setHeld(true)).rejects.toBe(failure);
  expect(track.stop).toHaveBeenCalledOnce();
  expect(track.unmute).not.toHaveBeenCalled();
  const retry = microphone();
  createTracks.mockResolvedValueOnce([retry]);
  await talk.setHeld(true);
  expect(retry.unmute).toHaveBeenCalledOnce();
  await talk.setHeld(false);
  expect(retry.mediaStreamTrack.enabled).toBe(false);
});
