import { expect, it, vi } from "vitest";
import type { VoiceSession, VoiceSessionState } from "../../voice";
import { reportCall } from "./reportCall";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

it("reports the call and its microphone once per change, and the state after a reload", () => {
  let state: [VoiceSessionState["phase"], boolean?] = ["disconnected"];
  let changed = () => {};
  reportCall({
    getSnapshot: () => {
      const [phase, micOn] = state;
      return { phase, call: micOn === undefined ? null : { members: [{ isLocal: true, micOn }] } };
    },
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => {};
    },
  } as unknown as VoiceSession);

  for (state of [
    ["connecting"],
    ["connected", true],
    ["reconnecting", true],
    ["rejoining", true],
    ["connected", true],
    ["connected", false],
    ["disconnecting"],
    ["disconnected"],
  ] as Array<typeof state>)
    changed();

  expect(invoke.mock.calls).toEqual(
    ["none", "muted", "open", "muted", "none"].map((call) => ["set_call", { call }]),
  );
});
