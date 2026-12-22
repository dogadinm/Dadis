import { beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopTalkShortcut } from "./DesktopTalkShortcut";

const { invoke, channels } = vi.hoisted(() => ({
  invoke: vi.fn(),
  channels: [] as Array<(held: boolean | null) => void>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    readonly id: number;
    constructor(onmessage: (held: boolean | null) => void) {
      this.id = channels.push(onmessage);
    }
  },
}));

describe("DesktopTalkShortcut", () => {
  beforeEach(() => {
    invoke.mockReset().mockResolvedValue(undefined);
    channels.length = 0;
  });

  it("releases a held shortcut immediately, ignoring late presses and repeated cleanup", async () => {
    const onHold = vi.fn();
    const onError = vi.fn();
    const stop = new DesktopTalkShortcut().listen("F9", onHold, onError);
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("listen_talk_key", {
        key: "F9",
        events: expect.objectContaining({ id: 1 }),
      }),
    );
    channels[0](true);
    channels[0](false);
    channels[0](true);
    stop();
    stop();
    channels[0](true);
    channels[0](null);
    expect(onHold.mock.calls).toEqual([[true], [false], [true], [false]]);
    expect(onError).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("stop_talk_key", { id: 1 }));
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("skips a cancelled start and waits for cleanup before replacing an in-flight key", async () => {
    const shortcut = new DesktopTalkShortcut();
    const onHold = vi.fn();
    const onError = vi.fn();
    let finish!: () => void;
    invoke.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    shortcut.listen("F8", onHold, onError)();
    const stop = shortcut.listen("F9", onHold, onError);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    stop();
    const stopNext = shortcut.listen("F10", onHold, onError);
    channels[0](true);
    expect(invoke).toHaveBeenCalledTimes(1);
    finish();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
    expect(invoke.mock.calls.map(([command, args]) => [command, args.key ?? args.id])).toEqual([
      ["listen_talk_key", "F9"],
      ["stop_talk_key", 1],
      ["listen_talk_key", "F10"],
    ]);
    channels[0](null);
    channels[1](true);
    expect(onHold.mock.calls).toEqual([[true]]);
    expect(onError).not.toHaveBeenCalled();
    stopNext();
  });

  it("fails closed if Windows cannot reserve the selected key", async () => {
    const onHold = vi.fn();
    const onError = vi.fn();
    const stop = new DesktopTalkShortcut().listen("F8", onHold, onError);
    await vi.waitFor(() => expect(channels).toHaveLength(1));
    channels[0](null);
    channels[0](true);
    stop();
    expect(onHold.mock.calls).toEqual([[false]]);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("fails closed on IPC errors", async () => {
    invoke.mockRejectedValueOnce(new Error("Unavailable"));
    const onHold = vi.fn();
    const onError = vi.fn();
    new DesktopTalkShortcut().listen("F9", onHold, onError);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onHold.mock.calls).toEqual([[false]]);
  });
});
