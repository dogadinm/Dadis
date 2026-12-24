import type { RoomAccessProvider } from "./RoomAccessProvider";
import {
  MAX_VOLUME,
  type AudioRoute,
  type CreateVoiceEngine,
  type VoiceEngine,
  type VoiceJoinOptions,
  type VoiceSnapshot,
} from "./VoiceEngine";
import { VoiceError } from "./VoiceError";

export interface VoiceSessionJoinOptions extends VoiceJoinOptions {
  readonly invitation?: string;
}

export interface VoiceSessionOptions {
  createEngine: CreateVoiceEngine;
  access: RoomAccessProvider;
}

export type VoiceCall = Omit<VoiceSnapshot, "phase"> & {
  readonly room: string;
  readonly name: string;
};

export type VoiceSessionState = Readonly<
  {
    busy: boolean;
    error: VoiceError | null;
  } & (
    | { phase: "disconnected" | "connecting" | "disconnecting"; call: null }
    | { phase: VoiceSnapshot["phase"]; call: VoiceCall }
  )
>;

export function isMicEnabled(call: VoiceCall | null) {
  return call?.members.find((member) => member.isLocal)?.micOn ?? false;
}

interface Attempt {
  controller: AbortController;
  engine?: VoiceEngine;
  closing?: Promise<void>;
  talking?: symbol;
}

const idle = { phase: "disconnected", call: null, busy: false, error: null } as const;

export class VoiceSession {
  private readonly options: VoiceSessionOptions;
  private readonly listeners = new Set<() => void>();
  private current: Attempt | null = null;
  private state: VoiceSessionState = idle;

  constructor(options: VoiceSessionOptions) {
    this.options = options;
  }

  getSnapshot = (): VoiceSessionState => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  clearError() {
    if (this.state.error) this.update({ ...this.state, error: null });
  }

  async join(
    room: string,
    name: string,
    { micEnabled, devices, voiceThresholdDb, invitation }: VoiceSessionJoinOptions = {
      micEnabled: true,
    },
  ): Promise<boolean> {
    if (this.current) return false;
    const options = {
      micEnabled,
      ...(devices && { devices: { ...devices } }),
      ...(voiceThresholdDb !== undefined && { voiceThresholdDb }),
    };
    const attempt: Attempt = { controller: new AbortController() };
    const { signal } = attempt.controller;
    this.current = attempt;
    this.update({ ...idle, phase: "connecting" });

    try {
      signal.throwIfAborted();
      const { access: provider } = this.options;
      const access =
        invitation === undefined
          ? await provider.request(room, name, signal)
          : await provider.request(room, name, signal, invitation);
      signal.throwIfAborted();

      const engine = this.createEngine(attempt, access.room, access.name);
      attempt.engine = engine;
      // Never downgrade voice activation to a continuously open microphone.
      if (voiceThresholdDb !== undefined && !engine.setVoiceActivation)
        throw new VoiceError("activation");
      await engine.join(access.url, access.token, options);
      signal.throwIfAborted();
      if (!this.state.call) throw new VoiceError("connection");
      return true;
    } catch (cause) {
      if (signal.aborted) {
        // A canceled join must finish its own cleanup before the caller can retry.
        await attempt.closing;
      } else {
        const error = cause instanceof VoiceError ? cause : new VoiceError("connection", cause);
        await this.close(attempt, error);
      }
      return false;
    }
  }

  leave(): Promise<void> {
    return this.current ? this.close(this.current, null) : Promise.resolve();
  }

  setMicEnabled(enabled: boolean) {
    return this.control(async (engine, signal) => {
      await engine.setMicEnabled(enabled);
      if (!signal.aborted && enabled && this.state.call?.deafened) engine.setDeafened(false);
    });
  }

  async setTalking(held: boolean) {
    const attempt = this.current;
    const engine = attempt?.engine;
    if (!attempt || !engine?.setTalkHeld || !!attempt.talking === held) return;
    if (held && (this.state.phase !== "connected" || this.state.busy || this.state.call.deafened))
      return;
    // Release must also reach the engine during connection and device changes.
    const press = held ? Symbol() : undefined;
    attempt.talking = press;
    if (held) this.clearError();
    try {
      await engine.setTalkHeld(held);
    } catch (cause) {
      if (attempt.controller.signal.aborted) return;
      if (held && attempt.talking !== press) return;
      attempt.talking = undefined;
      const error = new VoiceError("microphone", cause);
      if (held) this.update({ ...this.state, error });
      else await this.close(attempt, error);
    }
  }

  async setVoiceActivation(thresholdDb: number | null) {
    let applied = false;
    await this.control(async (engine, signal) => {
      if (!engine.setVoiceActivation) throw new VoiceError("activation");
      if (this.current?.talking) await this.setTalking(false);
      if (signal.aborted) return;
      // Do not turn a gated mic into an open one without a fresh user action.
      if (thresholdDb === null && isMicEnabled(this.state.call)) {
        await engine.setMicEnabled(false);
        if (signal.aborted) return;
        if (isMicEnabled(this.state.call)) throw new VoiceError("microphone");
      }
      try {
        await engine.setVoiceActivation(thresholdDb);
        applied = !signal.aborted;
      } catch (reason) {
        throw new VoiceError("activation", reason);
      }
    });
    return applied;
  }

  async setDevices(devices: AudioRoute) {
    const route = { ...devices };
    let applied = false;
    await this.control(async (engine, signal) => {
      if (this.current?.talking) await this.setTalking(false);
      if (signal.aborted) return;
      if (!engine.setDevices) throw new VoiceError("devices");
      try {
        await engine.setDevices(route);
        applied = !signal.aborted;
      } catch (reason) {
        throw new VoiceError("devices", reason);
      }
    });
    return applied;
  }

  setDeafened(deafened: boolean) {
    return this.control(async (engine, signal) => {
      if (deafened && this.current?.talking) await this.setTalking(false);
      if (signal.aborted) return;
      // Restoring playback never unmutes the local microphone.
      if (deafened && isMicEnabled(this.state.call)) await engine.setMicEnabled(false);
      if (!signal.aborted) engine.setDeafened(deafened);
    });
  }

  retryPlayback() {
    return this.control((engine) => engine.retryPlayback());
  }

  setUserVolume(id: string, volume: number) {
    if (!this.state.call || !Number.isFinite(volume)) return;
    this.current?.engine?.setUserVolume(id, Math.max(0, Math.min(MAX_VOLUME, volume)));
  }

  private createEngine(attempt: Attempt, room: string, name: string) {
    const { signal } = attempt.controller;
    return this.options.createEngine({
      onChange: ({ phase, ...audio }) => {
        if (signal.aborted) return;
        this.update({ ...this.state, phase, call: { ...audio, room, name } });
        if (!signal.aborted && phase === "reconnecting" && attempt.talking) void this.setTalking(false);
      },
      onError: (error) => {
        if (!signal.aborted) this.update({ ...this.state, error });
      },
      onDisconnected: () => {
        if (signal.aborted) return;
        const kind = this.state.call ? "disconnected" : "connection";
        attempt.controller.abort();
        this.current = null;
        this.update({ ...idle, error: new VoiceError(kind) });
      },
    });
  }

  private close(attempt: Attempt, error: VoiceError | null) {
    if (attempt.closing) return attempt.closing;
    if (attempt.controller.signal.aborted) return Promise.resolve();
    // Invalidate pending requests and SDK callbacks before beginning async teardown.
    attempt.controller.abort();
    // A subscriber may call leave again when it sees "disconnecting".
    attempt.closing = this.release(attempt, error).then((reason) => {
      this.current = null;
      this.update({ ...idle, error: reason });
    });
    this.update({ ...idle, phase: "disconnecting" });
    return attempt.closing;
  }

  private async release(attempt: Attempt, error: VoiceError | null) {
    try {
      await attempt.engine?.leave();
    } catch (cause) {
      error ??= new VoiceError("control", cause);
    }
    return error;
  }

  private async control(action: (engine: VoiceEngine, signal: AbortSignal) => Promise<void>) {
    const attempt = this.current;
    if (!attempt?.engine || this.state.busy || this.state.phase !== "connected") return;
    const { signal } = attempt.controller;
    this.update({ ...this.state, busy: true, error: null });
    if (signal.aborted) return;
    let error = null;
    try {
      await action(attempt.engine, signal);
    } catch (cause) {
      error = cause instanceof VoiceError ? cause : new VoiceError("control", cause);
    }
    if (!signal.aborted) this.update({ ...this.state, busy: false, error: error ?? this.state.error });
  }

  private update(state: VoiceSessionState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
