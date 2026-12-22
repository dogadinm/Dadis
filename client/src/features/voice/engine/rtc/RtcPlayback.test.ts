// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { RtcPlayback } from "./RtcPlayback";

function setup() {
  const change = vi.fn();
  const playback = new RtcPlayback(change);
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.stubGlobal("MediaStream", class {});
  const track = { stop: vi.fn() };
  const attach = (id: string) => {
    playback.attach(id, track as unknown as MediaStreamTrack);
    return document.querySelectorAll("audio")[document.querySelectorAll("audio").length - 1];
  };
  return { change, playback, play, track, attach };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("restores volumes on reconnect, resets them when a member leaves and never stops transport tracks", () => {
  const { playback, attach, track } = setup();
  const first = attach("a");
  playback.setVolume("a", 0.3);
  playback.setDeafened(true);
  expect(first.volume).toBe(0);
  playback.detachAll();
  expect(first.srcObject).toBeNull();
  const next = attach("a");
  expect(next.volume).toBe(0);
  playback.setDeafened(false);
  expect(next.volume).toBe(0.3);
  playback.forget("a");
  expect(playback.volumeFor("a")).toBe(1);
  expect(document.querySelector("audio")).toBeNull();
  expect(track.stop).not.toHaveBeenCalled();
});

it("retries blocked playback and ignores a detached player's pending rejection", async () => {
  const { playback, attach, play, change } = setup();
  play.mockRejectedValueOnce(new Error("blocked"));
  attach("a");
  await vi.waitFor(() => expect(playback.blocked).toBe(true));
  await playback.retry();
  expect(playback.blocked).toBe(false);
  expect(change).toHaveBeenCalledTimes(2);
  play.mockRejectedValueOnce(new Error("late"));
  attach("b");
  playback.forget("b");
  await Promise.resolve();
  expect(playback.blocked).toBe(false);
  expect(change).toHaveBeenCalledTimes(2);
});

it("rolls back earlier output changes when a later player rejects the device", async () => {
  const { playback, attach } = setup();
  const first = attach("a");
  const second = attach("b");
  first.setSinkId = vi.fn(async (id: string) => {
    Object.defineProperty(first, "sinkId", { configurable: true, value: id });
  });
  second.setSinkId = vi.fn().mockRejectedValue(new Error("missing device"));
  await expect(playback.setOutput("headset")).rejects.toMatchObject({ kind: "devices" });
  expect(playback.outputId).toBe("");
  expect(first.setSinkId).toHaveBeenLastCalledWith("");
});

it("does not start a detached audio element after an asynchronous output switch", async () => {
  const { playback, attach, play } = setup();
  const first = attach("a");
  first.setSinkId = vi.fn().mockResolvedValue(undefined);
  await playback.setOutput("headset");
  const original = HTMLMediaElement.prototype.setSinkId;
  HTMLMediaElement.prototype.setSinkId = vi.fn().mockResolvedValue(undefined);
  try {
    attach("b");
    playback.detachAll();
    await Promise.resolve();
    expect(play).toHaveBeenCalledOnce();
  } finally {
    HTMLMediaElement.prototype.setSinkId = original;
  }
});
