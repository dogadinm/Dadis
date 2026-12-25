// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Shortcuts } from "../Shortcuts";
import { PushToTalkButton } from "./PushToTalkButton";

afterEach(cleanup);

function setup(global = true) {
  let listener: ((held: boolean) => void) | undefined;
  const shortcuts: Shortcuts = {
    global,
    listen(_key, onHold) {
      listener = onHold;
      return () => {
        listener = undefined;
      };
    },
  };
  const onHold = vi.fn();
  const props = { talkKey: "Mouse4" as const, shortcuts, onHold, disabled: false, micOn: false };
  const { rerender, unmount } = render(<PushToTalkButton {...props} />);
  const button = screen.getByRole("button");
  const press = (held: boolean) => listener?.(held);
  expect(button.textContent).toContain("Мышь 4");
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

it("works with an open dialog, for example the settings", () => {
  const { press, onHold } = setup();
  render(
    <dialog open>
      <input />
    </dialog>,
  );
  press(true);
  fireEvent.focusIn(screen.getByRole("textbox"));
  expect(onHold.mock.calls).toEqual([[true]]);
  press(false);
  expect(onHold.mock.calls).toEqual([[true], [false]]);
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
