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
  // The user joins people who are already in the group.
  const join = (people: string[]) => {
    show(people);
    expect(sounds()).toEqual(["joined"]);
  };
  return { show, join, leave, sounds };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("plays when another person joins and leaves", () => {
  const { show, join, sounds } = setup();
  join(["bob"]);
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
  const { show, join, sounds } = setup();
  join(["bob", "carol"]);
  show(["carol"]);
  vi.advanceTimersByTime(400);
  show(["carol"]);
  vi.advanceTimersByTime(100);
  expect(sounds()).toEqual(["left"]);
});

it("plays once when the user joins, leaves or changes the group", () => {
  const { show, join, leave, sounds } = setup();
  // A failed attempt to join never becomes a call.
  leave();
  expect(sounds()).toEqual([]);

  join([]);
  leave();
  // The session reports the end of a call in several steps.
  leave();
  expect(sounds()).toEqual(["left"]);

  join(["bob"]);
  // Bob leaves at the same moment, but the user hears only the own exit.
  show([]);
  leave();
  show(["carol", "dana"]);
  expect(sounds()).toEqual(["left", "joined"]);
});

it("reports only real changes after a reconnect", () => {
  const { show, join, sounds } = setup();
  join(["bob", "carol"]);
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

it("plays when the user falls out of the call and comes back", () => {
  const { show, join, sounds } = setup();
  join(["bob"]);
  show(["bob"], { phase: "reconnecting" });
  expect(sounds()).toEqual([]);
  // Every failed attempt changes the state of the session.
  show([], { phase: "rejoining" });
  show([], { phase: "rejoining" });
  expect(sounds()).toEqual(["left"]);
  show(["bob", "carol"]);
  expect(sounds()).toEqual(["joined"]);
});

it("ignores a short reconnect of another person", () => {
  const { show, join, sounds } = setup();
  join(["bob"]);
  show([]);
  vi.advanceTimersByTime(300);
  show(["bob"]);
  expect(sounds()).toEqual([]);
});

it("stays silent while the user has turned the sound off", () => {
  const { show, join, leave, sounds } = setup();
  join(["bob"]);
  show(["bob", "carol"], { deafened: true });
  show(["carol"], { deafened: true });
  expect(sounds()).toEqual([]);
  // The changes made in silence are not reported later.
  show(["carol"]);
  expect(sounds()).toEqual([]);

  show(["carol"], { deafened: true });
  leave();
  expect(sounds()).toEqual([]);
  join(["carol"]);
});
