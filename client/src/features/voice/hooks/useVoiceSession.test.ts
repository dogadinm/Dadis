// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VoiceSession, VoiceError, type RoomAccessProvider } from "../../../voice";
import { useVoiceSession } from "./useVoiceSession";

afterEach(cleanup);

function setup() {
  const request = vi.fn<RoomAccessProvider["request"]>(async () => {
    throw new VoiceError("accessDenied");
  });
  const session = new VoiceSession({ access: { request }, createEngine: vi.fn() });
  return { session, request };
}

it("subscribes to the current session and stops observing the previous one", async () => {
  const first = setup().session;
  const second = setup().session;
  const { result, rerender } = renderHook((session) => useVoiceSession(session), {
    initialProps: first,
  });
  await act(async () => {
    await first.join("lobby", "Alex");
  });
  expect(result.current.error?.kind).toBe("accessDenied");
  rerender(second);
  expect(result.current).toBe(second.getSnapshot());
  act(() => first.clearError());
  expect(result.current).toBe(second.getSnapshot());
});

it("aborts pending access when the owner unmounts", async () => {
  const { session, request } = setup();
  request.mockImplementationOnce(
    (_room, _name, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
  );
  const { unmount } = renderHook(() => useVoiceSession(session));
  let joining!: Promise<boolean>;
  act(() => {
    joining = session.join("lobby", "Alex");
  });
  unmount();
  expect(request.mock.calls[0][2].aborted).toBe(true);
  expect(await joining).toBe(false);
  expect(session.getSnapshot()).toMatchObject({ phase: "disconnected", error: null });
});
