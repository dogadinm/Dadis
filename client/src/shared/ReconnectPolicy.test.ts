import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReconnectPolicy } from "./ReconnectPolicy";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("never gives up, but waits longer after every failure", () => {
  const policy = new ReconnectPolicy();
  policy.connected();
  const pauses = Array.from({ length: 6 }, () => policy.nextDelay());
  expect(pauses).toEqual([500, 1500, 4000, 10_000, 10_000, 10_000]);
  policy.reset();
  expect(policy.nextDelay()).toBe(500);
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
