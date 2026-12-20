// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TalkShortcut } from "../../settings/AudioDevices";
import { PushToTalkButton } from "./PushToTalkButton";

afterEach(cleanup);

function setup(global = true) {
  let listener: ((held: boolean) => void) | undefined;
  const shortcut: TalkShortcut = {
    global,
    listen(_key, onHold) {
      listener = onHold;
      return () => {
        listener = undefined;
      };
    },
  };
  const onHold = vi.fn();
  const props = { keyCode: "F9" as const, shortcut, onHold, disabled: false, micOn: false };
  const { rerender, unmount } = render(<PushToTalkButton {...props} />);
  const button = screen.getByRole("button");
  const press = (held: boolean) => listener?.(held);
  return {
    button,
    press,
    onHold,
    unmount,
    disable: () => rerender(<PushToTalkButton {...props} disabled />),
  };
}

it("releases the web shortcut on blur even without a keyup", () => {
  const { press, onHold } = setup(false);
  press(true);
  fireEvent.blur(window);
  expect(onHold.mock.calls).toEqual([[true], [false]]);
  press(false);
  expect(onHold).toHaveBeenCalledTimes(2);
});

it("keeps the global shortcut held in the background but releases on page teardown", () => {
  const { press, onHold } = setup();
  press(true);
  fireEvent.blur(window);
  expect(onHold.mock.calls).toEqual([[true]]);
  press(false);
  press(true);
  window.dispatchEvent(new Event("pagehide"));
  expect(onHold.mock.calls).toEqual([[true], [false], [true], [false]]);
});

it("releases when a dialog gets focus and rejects further presses until it closes", () => {
  const { press, onHold } = setup();
  press(true);
  const modal = render(
    <dialog open>
      <input />
    </dialog>,
  );
  fireEvent.focusIn(screen.getByRole("textbox"));
  expect(onHold.mock.calls).toEqual([[true], [false]]);
  press(false);
  press(true);
  press(false);
  expect(onHold).toHaveBeenCalledTimes(2);
  modal.unmount();
  press(true);
  expect(onHold).toHaveBeenLastCalledWith(true);
});

it.each(["disable", "unmount"] as const)("releases and stops listening on %s", (action) => {
  const controls = setup();
  controls.press(true);
  controls[action]();
  controls.press(true);
  expect(controls.onHold.mock.calls).toEqual([[true], [false]]);
});

it("only the original pointer can release its hold, even when the shortcut is pressed too", () => {
  const { button, press, onHold } = setup();
  button.setPointerCapture = vi.fn();
  fireEvent.pointerDown(button, { button: 0, pointerId: 7, isPrimary: true });
  expect(button.setPointerCapture).toHaveBeenCalledWith(7);
  press(true);
  press(false);
  fireEvent.pointerUp(button, { pointerId: 8 });
  expect(onHold.mock.calls).toEqual([[true]]);
  fireEvent.pointerCancel(button, { pointerId: 7 });
  fireEvent.lostPointerCapture(button, { pointerId: 7 });
  expect(onHold.mock.calls).toEqual([[true], [false]]);
});

it("a focused button only transmits while held and releases on blur even on desktop", () => {
  const { button, onHold } = setup();
  fireEvent.keyDown(button, { key: " " });
  fireEvent.keyDown(button, { key: " ", repeat: true });
  fireEvent.blur(button);
  fireEvent.keyUp(button, { key: " " });
  expect(onHold.mock.calls).toEqual([[true], [false]]);
});
