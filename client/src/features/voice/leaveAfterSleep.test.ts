import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VoiceSession } from "../../voice";
import { leaveAfterSleep } from "./leaveAfterSleep";

const minute = 60_000;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("leaves the call only after the computer has slept for a while", () => {
  const leave = vi.fn();
  leaveAfterSleep({ leave } as unknown as VoiceSession);
  // During sleep the clock goes on, but the timers do not.
  const sleep = (ms: number) => {
    vi.setSystemTime(Date.now() + ms);
    vi.advanceTimersByTime(minute);
  };
  vi.advanceTimersByTime(60 * minute);
  sleep(3 * minute);
  expect(leave).not.toHaveBeenCalled();
  sleep(8 * 60 * minute);
  expect(leave).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(60 * minute);
  expect(leave).toHaveBeenCalledOnce();
});
