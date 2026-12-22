// @vitest-environment jsdom
import { fireEvent } from "@testing-library/dom";
import { afterEach, expect, it, vi } from "vitest";
import { BrowserTalkShortcut } from "./BrowserTalkShortcut";

const key = { code: "F9" };

function setup() {
  const onHold = vi.fn();
  const stop = new BrowserTalkShortcut().listen("F9", onHold);
  return { onHold, stop };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("only handles the configured key and releases even if a modifier was pressed later", () => {
  const { onHold, stop } = setup();
  expect(fireEvent.keyDown(window, { code: "F8" })).toBe(true);
  expect(fireEvent.keyDown(window, { ...key, ctrlKey: true })).toBe(true);
  expect(onHold).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(window, key)).toBe(false);
  fireEvent.keyDown(window, { ...key, repeat: true });
  fireEvent.keyDown(window, key);
  fireEvent.keyUp(window, { code: "F8" });
  expect(onHold.mock.calls).toEqual([[true]]);
  fireEvent.keyUp(window, { ...key, ctrlKey: true });
  fireEvent.keyUp(window, key);
  expect(onHold.mock.calls).toEqual([[true], [false]]);
  stop();
});

it("does not capture presses in a field, an open dialog, or a hidden page", () => {
  const { onHold, stop } = setup();
  const input = document.body.appendChild(document.createElement("input"));
  expect(fireEvent.keyDown(input, key)).toBe(true);
  const dialog = document.body.appendChild(document.createElement("dialog"));
  dialog.open = true;
  expect(fireEvent.keyDown(window, key)).toBe(true);
  dialog.open = false;
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  expect(fireEvent.keyDown(window, key)).toBe(true);
  expect(onHold).not.toHaveBeenCalled();
  stop();
});

it.each(["blur", "pagehide", "visibilitychange"])(
  "releases once on %s and requires a fresh press",
  (event) => {
    const { onHold, stop } = setup();
    fireEvent.keyDown(window, key);
    const target = event === "visibilitychange" ? document : window;
    target.dispatchEvent(new Event(event));
    fireEvent.keyDown(window, { ...key, repeat: true });
    fireEvent.keyUp(window, key);
    expect(onHold.mock.calls).toEqual([[true], [false]]);
    fireEvent.keyDown(window, key);
    stop();
    fireEvent.keyDown(window, key);
    expect(onHold.mock.calls).toEqual([[true], [false], [true], [false]]);
  },
);
