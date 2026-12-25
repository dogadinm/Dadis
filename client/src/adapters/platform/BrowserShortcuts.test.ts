// @vitest-environment jsdom
import { fireEvent } from "@testing-library/dom";
import { afterEach, expect, it, vi } from "vitest";
import type { ShortcutKey } from "../../features/voice/Shortcuts";
import { BrowserShortcuts } from "./BrowserShortcuts";

const key = { code: "F9" };

function setup(chosen: ShortcutKey = "F9") {
  const onHold = vi.fn();
  const stop = new BrowserShortcuts().listen(chosen, onHold);
  return { onHold, stop };
}

afterEach(() => {
  document.body.replaceChildren();
});

it("reports one press and one release, also while another key is held", () => {
  const { onHold, stop } = setup();
  expect(fireEvent.keyDown(window, { code: "F8" })).toBe(true);
  expect(onHold).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(window, { ...key, shiftKey: true })).toBe(false);
  fireEvent.keyDown(window, { ...key, repeat: true });
  fireEvent.keyUp(window, { code: "F8" });
  expect(onHold.mock.calls).toEqual([[true]]);
  fireEvent.keyUp(window, { ...key, ctrlKey: true });
  fireEvent.keyUp(window, key);
  expect(onHold.mock.calls).toEqual([[true], [false]]);
  stop();
  expect(fireEvent.keyDown(window, key)).toBe(true);
  expect(onHold).toHaveBeenCalledTimes(2);
});

it("works in a field of an open dialog", () => {
  const { onHold, stop } = setup();
  const dialog = document.body.appendChild(document.createElement("dialog"));
  dialog.open = true;
  const input = dialog.appendChild(document.createElement("input"));
  input.addEventListener("keydown", (event) => event.stopPropagation());
  fireEvent.keyDown(input, key);
  expect(onHold.mock.calls).toEqual([[true]]);
  stop();
  expect(onHold.mock.calls).toEqual([[true], [false]]);
});

it("keeps a side button of the mouse from going back in the history", () => {
  const { onHold, stop } = setup("Mouse4");
  expect(fireEvent.mouseDown(document.body, { button: 0 })).toBe(true);
  expect(fireEvent.mouseDown(document.body, { button: 4 })).toBe(true);
  expect(onHold).not.toHaveBeenCalled();
  expect(fireEvent.mouseDown(document.body, { button: 3 })).toBe(false);
  expect(fireEvent.mouseUp(document.body, { button: 3 })).toBe(false);
  expect(onHold.mock.calls).toEqual([[true], [false]]);
  stop();
});

it.each(["blur", "pagehide", "visibilitychange"])("releases the key once on %s", (event) => {
  const { onHold, stop } = setup();
  fireEvent.keyDown(window, key);
  const target = event === "visibilitychange" ? document : window;
  target.dispatchEvent(new Event(event));
  fireEvent.keyUp(window, key);
  expect(onHold.mock.calls).toEqual([[true], [false]]);
  stop();
});
