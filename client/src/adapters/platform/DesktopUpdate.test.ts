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
const found = { version: "0.5.1", tried: false };
const installs = () => call.mock.calls.filter(([command]) => command === "install_update").length;

let update: DesktopUpdate;
let credential: string | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  credential = "l1.code";
  update = new DesktopUpdate(async () => credential);
});
afterEach(() => {
  update.close();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("installs a new version at the start and opens Dadis if that fails", async () => {
  let fail: (reason: string) => void = () => {};
  let progress: Channel<number> | undefined;
  call.mockImplementation(async (command, args) => {
    if (command === "check_update") return found;
    progress = (args as { progress: Channel<number> }).progress;
    return new Promise((_, reject) => (fail = reject));
  });
  update.open();
  await vi.advanceTimersByTimeAsync(0);
  progress?.onmessage(40);
  // Neither the limit for the check nor the hourly check disturbs a slow download.
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(call).toHaveBeenCalledTimes(2);
  expect(update.getSnapshot()).toEqual({
    starting: true,
    version: "0.5.1",
    progress: 40,
    failed: false,
  });

  fail("no space");
  await vi.advanceTimersByTimeAsync(0);
  expect(update.getSnapshot()).toEqual({
    starting: false,
    version: "0.5.1",
    progress: null,
    failed: true,
  });
  update.install();
  update.install();
  expect(installs()).toBe(2);
});

it("does not repeat an installation that changed nothing", async () => {
  call.mockResolvedValue({ ...found, tried: true });
  update.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(update.getSnapshot()).toMatchObject({ starting: false, version: "0.5.1", progress: null });
  expect(installs()).toBe(0);
});

it("opens Dadis when the server is silent and only offers what it finds later", async () => {
  let answer: (value: typeof found) => void = () => {};
  call.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  update.open();
  await vi.advanceTimersByTimeAsync(2_900);
  expect(update.getSnapshot().starting).toBe(true);
  await vi.advanceTimersByTimeAsync(100);
  expect(update.getSnapshot().starting).toBe(false);
  answer(found);
  await vi.advanceTimersByTimeAsync(0);
  expect(update.getSnapshot()).toMatchObject({ version: "0.5.1", progress: null });
  expect(installs()).toBe(0);
});

it("looks again soon after a failure and then once an hour, until it is closed", async () => {
  call.mockRejectedValueOnce("offline").mockResolvedValueOnce(null).mockResolvedValue(found);
  update.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(call).toHaveBeenLastCalledWith("check_update", { credential });
  expect(update.getSnapshot().starting).toBe(false);

  credential = "u1.device";
  await vi.advanceTimersByTimeAsync(60_000);
  expect(call).toHaveBeenLastCalledWith("check_update", { credential });
  expect(update.getSnapshot().version).toBeNull();

  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(update.getSnapshot().version).toBe("0.5.1");
  update.close();
  await vi.advanceTimersByTimeAsync(5 * 60 * 60_000);
  expect(call).toHaveBeenCalledTimes(3);
});
