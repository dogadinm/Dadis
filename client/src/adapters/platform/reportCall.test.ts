import { expect, it, vi } from "vitest";
import type { VoiceSession, VoiceSessionState } from "../../voice";
import { reportCall } from "./reportCall";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

it("reports the start and the end of a call once, and the state after a reload", () => {
  let phase: VoiceSessionState["phase"] = "disconnected";
  let changed = () => {};
  reportCall({
    getSnapshot: () => ({ phase }),
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => {};
    },
  } as unknown as VoiceSession);

  for (phase of [
    "connecting",
    "connected",
    "reconnecting",
    "rejoining",
    "connected",
    "disconnecting",
    "disconnected",
  ] as const)
    changed();

  expect(invoke.mock.calls).toEqual([false, true, false].map((inCall) => ["set_in_call", { inCall }]));
});
