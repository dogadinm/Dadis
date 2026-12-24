import type { VoiceError, VoiceSession } from "../../voice";
import type { Account } from "../account/Account";
import type { Lobby } from "../lobby/Lobby";
import { noTraffic, TrafficMeter, type MeasuredPeer, type Traffic } from "./traffic";

const sampleMs = 5_000;
const eventLimit = 100;

export type DiagnosticSource = "call" | "lobby" | "account";

export interface DiagnosticEvent {
  readonly id: number;
  readonly at: Date;
  readonly source: DiagnosticSource;
  readonly text: string;
}

export interface DiagnosticsSnapshot {
  readonly traffic: Traffic;
  readonly reconnects: number;
  readonly events: readonly DiagnosticEvent[];
}

// A voice engine reports each of its WebRTC connections here once.
export interface ConnectionMonitor {
  peer(peer: MeasuredPeer): void;
}

function describe({ kind, status, cause }: VoiceError) {
  // Messages of nested errors can include addresses or credentials. Their names cannot.
  const details = [status, cause instanceof Error && cause.name].filter(Boolean).join(", ");
  return details ? `${kind} (${details})` : kind;
}

// Everything the application records about itself. Kept in memory and never sent anywhere.
export class Diagnostics implements ConnectionMonitor {
  private readonly listeners = new Set<() => void>();
  private readonly meter = new TrafficMeter();
  private timer?: ReturnType<typeof setInterval>;
  private nextId = 0;
  private state: DiagnosticsSnapshot = { traffic: noTraffic, reconnects: 0, events: [] };

  constructor(readonly environment: { readonly version: string; readonly system: string }) {}

  getSnapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  watchSession(session: VoiceSession) {
    let { phase, error } = session.getSnapshot();
    session.subscribe(() => {
      const next = session.getSnapshot();
      if (next.phase !== phase) {
        const lost = next.phase === "reconnecting" || next.phase === "rejoining";
        if (lost && phase === "connected") this.update({ reconnects: this.state.reconnects + 1 });
        phase = next.phase;
        this.record("call", phase);
      }
      if (next.error !== error) {
        error = next.error;
        if (error) this.record("call", "error: " + describe(error));
      }
    });
  }

  watchLobby(lobby: Lobby) {
    let { phase, error } = lobby.getSnapshot();
    lobby.subscribe(() => {
      const next = lobby.getSnapshot();
      if (next.phase !== phase) {
        phase = next.phase;
        this.record("lobby", phase);
      }
      if (next.error !== error) {
        error = next.error;
        if (error) this.record("lobby", "error: " + error);
      }
    });
  }

  watchAccount(account: Account) {
    let { phase, error } = account.getSnapshot();
    account.subscribe(() => {
      const next = account.getSnapshot();
      if (next.phase !== phase) {
        phase = next.phase;
        this.record("account", phase);
      }
      if (next.error !== error) {
        error = next.error;
        if (error) this.record("account", "error: " + error);
      }
    });
  }

  peer(peer: MeasuredPeer) {
    this.meter.add(peer);
    this.timer ??= setInterval(() => void this.refresh(), sampleMs);
  }

  refresh = async () => {
    const traffic = await this.meter.sample();
    if (!this.meter.active) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.update({ traffic });
  };

  private record(source: DiagnosticSource, text: string) {
    const last = this.state.events.at(-1);
    // A long outage repeats the same error and would push everything else out of the list.
    if (last?.source === source && last.text === text) return;
    const event = { id: this.nextId++, at: new Date(), source, text };
    this.update({ events: [...this.state.events, event].slice(-eventLimit) });
  }

  private update(changes: Partial<DiagnosticsSnapshot>) {
    this.state = { ...this.state, ...changes };
    for (const listener of this.listeners) listener();
  }
}
