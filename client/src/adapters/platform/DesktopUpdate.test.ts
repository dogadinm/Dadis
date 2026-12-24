import { Channel, invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopUpdate } from "./DesktopUpdate";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    constructor(readonly onmessage: (value: number) => void) {}
  },
}));
const call = vi.mocked(invoke);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("looks again soon after a failure and then once an hour, until it is closed", async () => {
  let credential = "l1.code";
  call.mockRejectedValueOnce("offline").mockResolvedValueOnce(null).mockResolvedValue("0.5.1");
  const update = new DesktopUpdate(() => credential);
  update.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(call).toHaveBeenLastCalledWith("check_update", { credential });

  credential = "u1.device";
  await vi.advanceTimersByTimeAsync(60_000);
  expect(call).toHaveBeenLastCalledWith("check_update", { credential });
  expect(update.getSnapshot()).toEqual({ version: null, progress: null, failed: false });

  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(update.getSnapshot().version).toBe("0.5.1");
  update.close();
  await vi.advanceTimersByTimeAsync(5 * 60 * 60_000);
  expect(call).toHaveBeenCalledTimes(3);
});

it("reports the download and lets the user retry a failed installation", async () => {
  let fail: (reason: string) => void = () => {};
  let progress: Channel<number> | undefined;
  call.mockImplementation(async (command, args) => {
    if (command === "check_update") return "0.5.1";
    progress = (args as { progress: Channel<number> }).progress;
    return new Promise((_, reject) => (fail = reject));
  });
  const update = new DesktopUpdate(() => "l1.code");
  update.install();
  expect(call).not.toHaveBeenCalled();
  update.open();
  await vi.advanceTimersByTimeAsync(0);

  update.install();
  update.install();
  progress?.onmessage(40);
  expect(update.getSnapshot()).toEqual({ version: "0.5.1", progress: 40, failed: false });
  // Neither the second click nor the timer disturbs the installation.
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(call).toHaveBeenCalledTimes(2);

  fail("no space");
  await vi.advanceTimersByTimeAsync(0);
  expect(update.getSnapshot()).toEqual({ version: "0.5.1", progress: null, failed: true });
  update.install();
  expect(call).toHaveBeenCalledTimes(3);
  update.close();
});
