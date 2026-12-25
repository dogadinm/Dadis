// @vitest-environment jsdom
import { fireEvent } from "@testing-library/dom";
import { beforeEach, expect, it, vi } from "vitest";
import { DesktopShortcuts } from "./DesktopShortcuts";

const { invoke, channels } = vi.hoisted(() => ({
  invoke: vi.fn(),
  channels: [] as Array<(held: boolean) => void>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    readonly id: number;
    constructor(onmessage: (held: boolean) => void) {
      this.id = channels.push(onmessage);
    }
  },
}));

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(undefined);
  channels.length = 0;
});

it("releases a held key at once when it stops, and ignores what comes later", async () => {
  const onHold = vi.fn();
  const stop = new DesktopShortcuts().listen("F9", onHold);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("listen_key", {
    key: "F9",
    events: expect.objectContaining({ id: 1 }),
  });
  channels[0](false);
  channels[0](true);
  channels[0](false);
  channels[0](true);
  stop();
  stop();
  channels[0](true);
  expect(onHold.mock.calls).toEqual([[true], [false], [true], [false]]);
  await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith("stop_key", { id: 1 }));
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("stops a key only after Dadis.exe has started to watch it", async () => {
  let finish!: () => void;
  invoke.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
  const shortcuts = new DesktopShortcuts();
  shortcuts.listen("F8", vi.fn())();
  shortcuts.listen("Mouse5", vi.fn());
  await Promise.resolve();
  expect(invoke.mock.calls.map(([command]) => command)).toEqual(["listen_key", "listen_key"]);
  finish();
  await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith("stop_key", { id: 1 }));
});

it("takes the key away from the page, but does not count it twice", () => {
  const onHold = vi.fn();
  const stop = new DesktopShortcuts().listen("F10", onHold);
  expect(fireEvent.keyDown(window, { code: "F10" })).toBe(false);
  expect(onHold).not.toHaveBeenCalled();
  stop();
  expect(fireEvent.keyDown(window, { code: "F10" })).toBe(true);
});
