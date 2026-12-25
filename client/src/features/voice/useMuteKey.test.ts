// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { VoiceSession } from "../../voice";
import type { ShortcutKey, Shortcuts } from "./Shortcuts";
import { useMuteKey } from "./useMuteKey";

afterEach(cleanup);

function setup() {
  let micOn = true;
  let inCall = true;
  const session = {
    getSnapshot: () => ({ call: inCall ? { members: [{ isLocal: true, micOn }] } : null }),
    setMicEnabled: vi.fn(async (enabled: boolean) => {
      micOn = enabled;
    }),
  };
  const pressed = new Map<ShortcutKey, (held: boolean) => void>();
  const shortcuts: Shortcuts = {
    global: true,
    listen(key, onHold) {
      pressed.set(key, onHold);
      return () => pressed.delete(key);
    },
  };
  const play = vi.fn();
  const hook = renderHook(
    (key: ShortcutKey | undefined) =>
      useMuteKey(session as unknown as VoiceSession, shortcuts, key, play),
    { initialProps: "Mouse4" },
  );
  const press = async (key: ShortcutKey) => {
    pressed.get(key)!(true);
    pressed.get(key)!(false);
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { session, pressed, play, press, end: () => (inCall = false), ...hook };
}

it("switches the microphone once per press and tells the result by ear", async () => {
  const { session, play, press } = setup();
  await press("Mouse4");
  await press("Mouse4");
  expect(session.setMicEnabled.mock.calls).toEqual([[false], [true]]);
  expect(play.mock.calls).toEqual([["muted"], ["unmuted"]]);
});

it("does not lose a quick second press while the first one is still at work", async () => {
  const { session, play, press } = setup();
  const setMicEnabled = session.setMicEnabled.getMockImplementation()!;
  let finish!: () => void;
  const opened = new Promise<void>((resolve) => (finish = resolve));
  session.setMicEnabled.mockImplementationOnce(async (enabled) => {
    await opened;
    await setMicEnabled(enabled);
  });
  await press("Mouse4");
  await press("Mouse4");
  expect(session.setMicEnabled).toHaveBeenCalledOnce();
  finish();
  await vi.waitFor(() => expect(play.mock.calls).toEqual([["muted"], ["unmuted"]]));
  expect(session.setMicEnabled.mock.calls).toEqual([[false], [true]]);
});

it("does not claim a change that did not happen", async () => {
  const { session, play, press, end } = setup();
  session.setMicEnabled.mockResolvedValueOnce(undefined);
  await press("Mouse4");
  expect(play.mock.calls).toEqual([["unmuted"]]);
  session.setMicEnabled.mockImplementationOnce(async () => void end());
  await press("Mouse4");
  expect(play).toHaveBeenCalledOnce();
});

it("follows the chosen key and stops without one", () => {
  const { pressed, rerender } = setup();
  rerender("F9");
  expect([...pressed.keys()]).toEqual(["F9"]);
  rerender(undefined);
  expect(pressed.size).toBe(0);
});
