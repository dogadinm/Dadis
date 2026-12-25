// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VoiceError, VoiceSession, type VoiceEvents } from "../../voice";
import { Diagnostics } from "./Diagnostics";
import type { Lobby, LobbySnapshot } from "../lobby/Lobby";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { createReport } from "./report";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const create = () => new Diagnostics({ version: "1.2.3", system: "Test OS" });
const texts = (diagnostics: Diagnostics) => diagnostics.getSnapshot().events.map(({ text }) => text);

function fakePeer(sent: number, received: number) {
  const entries = {
    transport: {
      type: "transport",
      bytesSent: sent,
      bytesReceived: received,
      selectedCandidatePairId: "pair",
    },
    pair: { type: "candidate-pair", currentRoundTripTime: 0.0304, localCandidateId: "local" },
    local: { type: "local-candidate", candidateType: "srflx", address: "192.0.2.7" },
    audio: { type: "inbound-rtp", kind: "audio", packetsReceived: 98, packetsLost: 2 },
  };
  const peer = { connectionState: "connected", getStats: async () => new Map(Object.entries(entries)) };
  return { entries, peer, asPeer: peer as unknown as RTCPeerConnection };
}

it("adds traffic across a reconnect, then stops polling", async () => {
  const diagnostics = create();
  const first = fakePeer(1_000_000, 4_000_000);
  diagnostics.peer(first.asPeer);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(diagnostics.getSnapshot().traffic).toEqual({
    sentBytes: 1_000_000,
    receivedBytes: 4_000_000,
    rttMs: 30,
    lossPercent: 2,
    route: "srflx",
  });

  first.peer.connectionState = "closed";
  const second = fakePeer(500_000, 500_000);
  diagnostics.peer(second.asPeer);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(diagnostics.getSnapshot().traffic).toMatchObject({
    sentBytes: 1_500_000,
    receivedBytes: 4_500_000,
  });

  second.peer.connectionState = "closed";
  await vi.advanceTimersByTimeAsync(5_000);
  expect(diagnostics.getSnapshot().traffic).toMatchObject({ sentBytes: 1_500_000, rttMs: null });
  expect(vi.getTimerCount()).toBe(0);
});

it("records call phases and errors without private details", async () => {
  let events!: VoiceEvents;
  const engine = { join: vi.fn(), leave: vi.fn() };
  const session = new VoiceSession({
    access: {
      request: async (room, name) => ({ room, name, url: "wss://private.test", token: "secret" }),
    },
    createEngine: (callbacks) => {
      events = callbacks;
      return engine as never;
    },
  });
  const diagnostics = create();
  diagnostics.watchSession(session);
  const audio = { members: [], deafened: false, playbackBlocked: false };
  engine.join.mockImplementation(async () => events.onChange({ phase: "connected", ...audio }));
  await session.join("Private room", "Alex");
  // Repeated snapshots, such as speaking indicators, are not events.
  events.onChange({ phase: "connected", ...audio });
  events.onChange({ phase: "reconnecting", ...audio });
  // DOMException is an Error in browsers, but not in jsdom.
  const cause = Object.assign(new Error("wss://private.test"), { name: "NotFoundError" });
  events.onError?.(new VoiceError("microphone", cause));
  await session.leave();

  expect(texts(diagnostics)).toEqual([
    "connecting",
    "connected",
    "reconnecting",
    "error: microphone (NotFoundError)",
    "disconnecting",
    "disconnected",
  ]);
  expect(diagnostics.getSnapshot().reconnects).toBe(1);
  const peer = fakePeer(1, 1);
  diagnostics.peer(peer.asPeer);
  await diagnostics.refresh();
  const report = createReport(diagnostics);
  expect(report).toContain("Dadis 1.2.3");
  expect(report).toContain("Маршрут: srflx");
  expect(report).not.toMatch(/private|secret|Alex|192\.0\.2/i);
});

it("counts an interruption once and does not repeat the same error", async () => {
  const events: VoiceEvents[] = [];
  const request = vi.fn(async (room: string, name: string) => ({ room, name, url: "", token: "" }));
  const session = new VoiceSession({
    access: { request },
    createEngine: (callbacks) => {
      events.push(callbacks);
      const snapshot = { members: [], deafened: false, playbackBlocked: false };
      const join = async () => callbacks.onChange({ phase: "connected", ...snapshot });
      return { join, leave: async () => {} } as never;
    },
    rejoin: { connected() {}, nextDelay: () => 1000, reset() {} },
  });
  const diagnostics = create();
  await session.join("Room", "Alex", { micEnabled: false });
  diagnostics.watchSession(session);
  for (let i = 0; i < 3; i++) request.mockRejectedValueOnce(new VoiceError("network"));
  events[0].onDisconnected();
  await vi.advanceTimersByTimeAsync(4000);
  const interruption = ["rejoining", "error: disconnected", "error: network", "connected"];
  expect(texts(diagnostics)).toEqual(interruption);
  expect(diagnostics.getSnapshot().reconnects).toBe(1);

  const audio = { members: [], deafened: false, playbackBlocked: false };
  events[1].onChange({ phase: "reconnecting", ...audio });
  events[1].onDisconnected();
  expect(texts(diagnostics).slice(4)).toEqual(["reconnecting", "rejoining", "error: disconnected"]);
  expect(diagnostics.getSnapshot().reconnects).toBe(2);
  await session.leave();
});

function watchLobby(diagnostics: Diagnostics) {
  let state: LobbySnapshot = { phase: "offline", groups: [], calls: [], online: [], error: null };
  let changed = () => {};
  diagnostics.watchLobby({
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => {};
    },
  } as unknown as Lobby);
  return (changes: Partial<LobbySnapshot>) => {
    state = { ...state, ...changes };
    changed();
  };
}

it("keeps only the latest events", () => {
  const diagnostics = create();
  const change = watchLobby(diagnostics);
  for (let i = 0; i < 105; i++) change({ phase: i % 2 ? "online" : "reconnecting" });
  change({ phase: "offline" });
  expect(texts(diagnostics)).toHaveLength(100);
  expect(texts(diagnostics).at(-1)).toBe("offline");
});

it("shows the newest event first and copies the report", async () => {
  vi.useRealTimers();
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const diagnostics = create();
  const change = watchLobby(diagnostics);
  change({ phase: "online" });
  change({ phase: "offline", error: "timeout" });
  render(<DiagnosticsPanel diagnostics={diagnostics} />);
  const items = screen.getAllByRole("listitem").map((item) => item.textContent);
  expect(items[0]).toContain("Лобби: error: timeout");
  fireEvent.click(screen.getByRole("button", { name: "Скопировать отчёт" }));
  await screen.findByText(/Отчёт скопирован/);
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Лобби: online"));
});
