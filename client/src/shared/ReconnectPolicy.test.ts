import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReconnectPolicy } from "./ReconnectPolicy";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function remainingDelays(policy: ReconnectPolicy) {
  const delays = [];
  for (let delay = policy.nextDelay(); delay !== undefined; delay = policy.nextDelay())
    delays.push(delay);
  return delays;
}

it("gives up after three attempts with growing pauses", () => {
  const policy = new ReconnectPolicy();
  policy.connected();
  expect(remainingDelays(policy)).toEqual([500, 1500, 4000]);
  expect(policy.nextDelay()).toBeUndefined();
  policy.reset();
  expect(remainingDelays(policy)).toEqual([500, 1500, 4000]);
});

it("starts over only after the connection was stable for more than 30 seconds", () => {
  const policy = new ReconnectPolicy();
  policy.connected();
  expect(policy.nextDelay()).toBe(500);
  policy.connected();
  vi.advanceTimersByTime(30_000);
  expect(policy.nextDelay()).toBe(1500);
  policy.connected();
  vi.advanceTimersByTime(30_001);
  expect(policy.nextDelay()).toBe(500);
});

it("does not count the time spent on failed attempts as a stable connection", () => {
  const policy = new ReconnectPolicy();
  policy.connected();
  expect(policy.nextDelay()).toBe(500);
  vi.advanceTimersByTime(60_000);
  expect(policy.nextDelay()).toBe(1500);
});
