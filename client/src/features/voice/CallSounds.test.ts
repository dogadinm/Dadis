import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VoiceSession, VoiceSessionState } from "../../voice";
import { CallSounds } from "./CallSounds";

function setup() {
  let state = { phase: "disconnected", call: null } as VoiceSessionState;
  let changed = () => {};
  const session = {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => {};
    },
  } as unknown as VoiceSession;
  const play = vi.fn();
  new CallSounds(play).watch(session);

  const show = (people: string[], { phase = "connected", deafened = false } = {}) => {
    const members = ["me", ...people].map((id) => ({ id, isLocal: id === "me" }));
    state = { phase, call: { members, deafened } } as unknown as VoiceSessionState;
    changed();
  };
  const leave = () => {
    state = { phase: "disconnected", call: null } as VoiceSessionState;
    changed();
  };
  const sounds = () => {
    vi.advanceTimersByTime(1000);
    const result = play.mock.calls.flat();
    play.mockClear();
    return result;
  };
  return { show, leave, sounds };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("plays when another person joins and leaves", () => {
  const { show, sounds } = setup();
  show(["bob"]);
  expect(sounds()).toEqual([]);
  show(["bob", "carol"]);
  expect(sounds()).toEqual(["joined"]);
  // Speaking and other changes keep the same people.
  show(["bob", "carol"]);
  expect(sounds()).toEqual([]);
  show(["carol"]);
  expect(sounds()).toEqual(["left"]);
  show(["bob", "carol"]);
  expect(sounds()).toEqual(["joined"]);
});

it("still reports a person who left while others keep changing", () => {
  const { show, sounds } = setup();
  show(["bob", "carol"]);
  show(["carol"]);
  vi.advanceTimersByTime(400);
  show(["carol"]);
  vi.advanceTimersByTime(100);
  expect(sounds()).toEqual(["left"]);
});

it("stays silent when the user joins, leaves or changes the group", () => {
  const { show, leave, sounds } = setup();
  show(["bob"]);
  show([]);
  leave();
  expect(sounds()).toEqual([]);
  show(["carol", "dana"]);
  leave();
  expect(sounds()).toEqual([]);
});

it("reports only real changes after a reconnect", () => {
  const { show, sounds } = setup();
  show(["bob", "carol"]);
  // LiveKit removes everyone just before it reports the lost connection.
  show([]);
  show([], { phase: "reconnecting" });
  expect(sounds()).toEqual([]);
  show([]);
  show(["bob", "carol"]);
  expect(sounds()).toEqual([]);

  show(["bob", "carol"], { phase: "reconnecting" });
  show(["carol"]);
  expect(sounds()).toEqual(["left"]);
});

it("ignores a short reconnect of another person", () => {
  const { show, sounds } = setup();
  show(["bob"]);
  show([]);
  vi.advanceTimersByTime(300);
  show(["bob"]);
  expect(sounds()).toEqual([]);
});

it("stays silent while the user has turned the sound off", () => {
  const { show, sounds } = setup();
  show(["bob"]);
  show(["bob", "carol"], { deafened: true });
  show(["carol"], { deafened: true });
  expect(sounds()).toEqual([]);
  // The changes made in silence are not reported later.
  show(["carol"]);
  expect(sounds()).toEqual([]);
});
