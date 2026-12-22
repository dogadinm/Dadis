import { expect, it, vi } from "vitest";
import { VoiceSession, type VoiceEngine, type VoiceSnapshot } from "../../voice";
import { applyAudioSettings } from "./applyAudioSettings";
import { defaultAudio, type AudioSettings } from "./SettingsStore";

const usb = { ...defaultAudio, inputId: "usb", outputId: "headphones" };

function setup() {
  let micOn = false;
  let change!: () => void;
  const calls: unknown[][] = [];
  const engine = {
    async join(_url, _token, options) {
      micOn = options?.micEnabled ?? true;
      change();
    },
    leave: vi.fn(async () => {}),
    setMicEnabled: vi.fn(async (enabled: boolean) => {
      calls.push(["mic", enabled]);
      micOn = enabled;
      change();
    }),
    setDevices: vi.fn(async ({ inputId, outputId }) => {
      calls.push(["devices", inputId, outputId]);
    }),
    setVoiceActivation: vi.fn(async (thresholdDb) => {
      calls.push(["threshold", thresholdDb]);
    }),
    setDeafened() {},
    setUserVolume() {},
    async retryPlayback() {},
  } satisfies VoiceEngine;
  const session = new VoiceSession({
    access: { request: async (room, name) => ({ room, name, url: "wss://media.test", token: "t" }) },
    createEngine: ({ onChange }) => {
      change = () => {
        const local = { id: "me", name: "Alex", isLocal: true, micOn, speaking: false, volume: 1 };
        const snapshot: VoiceSnapshot = {
          phase: "connected",
          members: [local],
          deafened: false,
          playbackBlocked: false,
        };
        onChange(snapshot);
      };
      return engine;
    },
  });
  const apply = (previous: AudioSettings, next: AudioSettings) =>
    applyAudioSettings(session, previous, next);
  return { session, engine, calls, apply, join: () => session.join("room", "Alex") };
}

it("leaves the call alone when nothing changed", async () => {
  const { apply, join, calls } = setup();
  await join();
  expect(await apply(usb, { ...usb, thresholdDb: -20, talkKey: "F9" })).toBe(true);
  expect(calls).toEqual([]);
});

it("refuses a call that is not ready for changes", async () => {
  const { apply, session, engine, join, calls } = setup();
  const joining = join();
  expect(session.getSnapshot().phase).toBe("connecting");
  expect(await apply(defaultAudio, usb)).toBe(false);
  await joining;

  let finish!: () => void;
  engine.setMicEnabled.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
  const muting = session.setMicEnabled(false);
  expect(session.getSnapshot().busy).toBe(true);
  expect(await apply(defaultAudio, usb)).toBe(false);
  finish();
  await muting;
  expect(calls).toEqual([]);
});

it("closes the open microphone before push-to-talk and any other change", async () => {
  const { apply, join, calls } = setup();
  await join();
  expect(await apply(defaultAudio, { ...usb, mode: "ptt" })).toBe(true);
  expect(calls).toEqual([
    ["mic", false],
    ["devices", "usb", "headphones"],
  ]);
});

it("stops when the open microphone stays on", async () => {
  const { apply, join, engine, calls } = setup();
  await join();
  engine.setMicEnabled.mockRejectedValueOnce(new Error("device"));
  expect(await apply(defaultAudio, { ...usb, mode: "ptt" })).toBe(false);
  expect(calls).toEqual([]);
});

it("does not touch the threshold after the devices failed", async () => {
  const { apply, join, engine, calls } = setup();
  await join();
  engine.setDevices.mockRejectedValueOnce(new Error("device"));
  expect(await apply(defaultAudio, { ...usb, mode: "voice" })).toBe(false);
  expect(calls).toEqual([]);
});

it("restores the devices when voice activation failed", async () => {
  const { apply, join, engine, calls } = setup();
  await join();
  engine.setVoiceActivation.mockRejectedValueOnce(new Error("worklet"));
  expect(await apply(defaultAudio, { ...usb, mode: "voice" })).toBe(false);
  expect(calls).toEqual([
    ["devices", "usb", "headphones"],
    ["devices", "", ""],
  ]);
});

it("turns voice activation on, adjusts it and turns it off", async () => {
  const { apply, join, calls } = setup();
  await join();
  const voice: AudioSettings = { ...defaultAudio, mode: "voice", thresholdDb: -30 };
  expect(await apply(defaultAudio, voice)).toBe(true);
  expect(await apply(voice, { ...voice, thresholdDb: -45 })).toBe(true);
  expect(await apply(voice, defaultAudio)).toBe(true);
  expect(calls).toEqual([
    ["threshold", -30],
    ["threshold", -45],
    // The session itself mutes before the gate is removed.
    ["mic", false],
    ["threshold", null],
  ]);
});
