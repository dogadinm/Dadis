import type { RoomAccessProvider } from "./RoomAccessProvider";
import {
  MAX_VOLUME,
  type AudioRoute,
  type CreateVoiceEngine,
  type VoiceEngine,
  type VoiceJoinOptions,
  type VoiceSnapshot,
} from "./VoiceEngine";
import { VoiceError, type VoiceErrorKind } from "./VoiceError";

export interface VoiceSessionJoinOptions extends VoiceJoinOptions {
  readonly accessCode?: string;
}

// How long to wait before joining again after a lost connection.
export interface RejoinPolicy {
  connected(): void;
  // Milliseconds before the next attempt.
  nextDelay(): number;
  reset(): void;
}

export interface VoiceSessionOptions {
  createEngine: CreateVoiceEngine;
  access: RoomAccessProvider;
  // Without it a lost connection ends the call.
  rejoin?: RejoinPolicy;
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
    // The engine restores a short interruption itself, which is "reconnecting". When it gives up,
    // the session joins again with a new engine, which is "rejoining".
    | { phase: VoiceSnapshot["phase"] | "rejoining"; call: VoiceCall }
  )
>;

export function isMicEnabled(call: VoiceCall | null) {
  return call?.members.find((member) => member.isLocal)?.micOn ?? false;
}

// What the user has chosen for the call. It outlives the connection.
interface Choice {
  micEnabled: boolean;
  deafened: boolean;
  devices?: AudioRoute;
  voiceThresholdDb?: number;
}

// One connection with its own engine.
interface Attempt {
  readonly controller: AbortController;
  engine?: VoiceEngine;
  talking?: symbol;
}

// From joining a room until leaving it. A new attempt replaces a lost connection.
interface Stay {
  readonly room: string;
  readonly name: string;
  readonly accessCode?: string;
  readonly choice: Choice;
  attempt: Attempt;
  retry?: ReturnType<typeof setTimeout>;
  closing?: Promise<void>;
}

const idle = { phase: "disconnected", call: null, busy: false, error: null } as const;

// Only these problems can pass by themselves.
const temporary: readonly VoiceErrorKind[] = ["network", "server", "connection", "disconnected"];

const newAttempt = (): Attempt => ({ controller: new AbortController() });

function asVoiceError(cause: unknown, kind: VoiceErrorKind) {
  return cause instanceof VoiceError ? cause : new VoiceError(kind, cause);
}

// Until the connection is back, the switches show what it will start with.
function withChoice(call: VoiceCall, { micEnabled, deafened }: Choice): VoiceCall {
  const members = call.members.map((member) =>
    member.isLocal ? { ...member, micOn: micEnabled } : member,
  );
  return { ...call, members, deafened };
}

// Without a connection it is unknown who else is in the room, and nobody hears the user.
function alone(call: VoiceCall): VoiceCall {
  const members = call.members
    .filter((member) => member.isLocal)
    .map((member) => ({ ...member, speaking: false }));
  const voiceActive = call.voiceActive === undefined ? undefined : false;
  return { ...call, members, voiceActive, playbackBlocked: false };
}

export class VoiceSession {
  private readonly options: VoiceSessionOptions;
  private readonly listeners = new Set<() => void>();
  private current: Stay | null = null;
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
    { micEnabled, devices, voiceThresholdDb, accessCode }: VoiceSessionJoinOptions = {
      micEnabled: true,
    },
  ): Promise<boolean> {
    if (this.current) return false;
    const stay: Stay = {
      room,
      name,
      accessCode,
      choice: { micEnabled, deafened: false, devices: devices && { ...devices }, voiceThresholdDb },
      attempt: newAttempt(),
    };
    this.current = stay;
    this.options.rejoin?.reset();
    this.update({ ...idle, phase: "connecting" });
    return this.connect(stay);
  }

  leave(): Promise<void> {
    return this.current ? this.close(this.current, null) : Promise.resolve();
  }

  // An explicit unmute also restores the sound.
  setMicEnabled(enabled: boolean) {
    return this.choose(enabled ? { micEnabled: true, deafened: false } : { micEnabled: false });
  }

  // Restoring playback never unmutes the local microphone.
  setDeafened(deafened: boolean) {
    return this.choose(deafened ? { micEnabled: false, deafened: true } : { deafened: false });
  }

  async setTalking(held: boolean) {
    const stay = this.current;
    const attempt = stay?.attempt;
    const engine = attempt?.engine;
    if (!stay || !attempt || !engine?.setTalkHeld || !!attempt.talking === held) return;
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
      else await this.close(stay, error);
    }
  }

  async setVoiceActivation(thresholdDb: number | null) {
    let applied = false;
    await this.control(async (engine, signal, { choice }) => {
      if (!engine.setVoiceActivation) throw new VoiceError("activation");
      await this.setTalking(false);
      if (signal.aborted) return;
      // Do not turn a gated mic into an open one without a fresh user action.
      if (thresholdDb === null && isMicEnabled(this.state.call)) {
        choice.micEnabled = false;
        await engine.setMicEnabled(false);
        if (signal.aborted) return;
        if (isMicEnabled(this.state.call)) throw new VoiceError("microphone");
      }
      try {
        await engine.setVoiceActivation(thresholdDb);
      } catch (reason) {
        throw new VoiceError("activation", reason);
      }
      if (signal.aborted) return;
      choice.voiceThresholdDb = thresholdDb ?? undefined;
      applied = true;
    });
    return applied;
  }

  async setDevices(devices: AudioRoute) {
    const route = { ...devices };
    let applied = false;
    await this.control(async (engine, signal, { choice }) => {
      await this.setTalking(false);
      if (signal.aborted) return;
      if (!engine.setDevices) throw new VoiceError("devices");
      try {
        await engine.setDevices(route);
      } catch (reason) {
        throw new VoiceError("devices", reason);
      }
      if (signal.aborted) return;
      choice.devices = route;
      applied = true;
    });
    return applied;
  }

  retryPlayback() {
    return this.control((engine) => engine.retryPlayback());
  }

  setUserVolume(id: string, volume: number) {
    if (!this.state.call || !Number.isFinite(volume)) return;
    this.current?.attempt.engine?.setUserVolume(id, Math.max(0, Math.min(MAX_VOLUME, volume)));
  }

  // The engine of the current attempt has not reported its first snapshot yet.
  private get opening() {
    return this.state.phase === "connecting" || this.state.phase === "rejoining";
  }

  // Opens a connection and tells whether it works.
  private async connect(stay: Stay) {
    const { attempt, choice } = stay;
    const { signal } = attempt.controller;
    try {
      signal.throwIfAborted();
      const access = await this.options.access.request(stay.room, stay.name, signal, stay.accessCode);
      signal.throwIfAborted();

      const engine = this.createEngine(stay, access.room, access.name);
      attempt.engine = engine;
      const { devices, voiceThresholdDb } = choice;
      // Never downgrade voice activation to a continuously open microphone.
      if (voiceThresholdDb !== undefined && !engine.setVoiceActivation)
        throw new VoiceError("activation");
      if (choice.deafened) engine.setDeafened(true);
      // An interrupted call goes on even if the microphone fails, so it is opened afterwards.
      const micEnabled = choice.micEnabled && this.state.phase === "connecting";
      await engine.join(access.url, access.token, { micEnabled, devices, voiceThresholdDb });
      signal.throwIfAborted();
      if (this.opening) throw new VoiceError("connection");
      this.options.rejoin?.connected();
      return true;
    } catch (cause) {
      this.lost(stay, attempt, asVoiceError(cause, "connection"));
      // A canceled join must finish its own cleanup before the caller can retry.
      await stay.closing;
      return false;
    }
  }

  private createEngine(stay: Stay, room: string, name: string) {
    const { attempt, choice } = stay;
    const { signal } = attempt.controller;
    return this.options.createEngine({
      onChange: ({ phase, ...audio }) => {
        if (signal.aborted) return;
        const { phase: previous, error } = this.state;
        const call = { ...audio, room, name };
        this.update({
          ...this.state,
          phase,
          call: phase === "connected" ? call : withChoice(call, choice),
          error: previous === "rejoining" ? null : error,
        });
        if (signal.aborted) return;
        if (phase === "reconnecting") void this.setTalking(false);
        else if (previous === "reconnecting" || previous === "rejoining") void this.follow(stay);
        else if (!this.state.busy) this.remember(stay);
      },
      onError: (error) => {
        if (!signal.aborted) this.update({ ...this.state, error });
      },
      onDisconnected: () => {
        this.lost(stay, attempt, new VoiceError(this.opening ? "connection" : "disconnected"));
      },
    });
  }

  // An interrupted call gets a new connection after a pause. Any other failure is the end.
  private lost(stay: Stay, attempt: Attempt, error: VoiceError) {
    if (attempt.controller.signal.aborted) return;
    const { call } = this.state;
    const { rejoin } = this.options;
    if (!call || !rejoin || !temporary.includes(error.kind)) {
      void this.close(stay, error);
      return;
    }
    attempt.controller.abort();
    void attempt.engine?.leave().catch(() => {});
    attempt.engine = undefined;
    stay.retry = setTimeout(() => {
      stay.attempt = newAttempt();
      void this.connect(stay);
    }, rejoin.nextDelay());
    this.update({ phase: "rejoining", busy: false, error, call: withChoice(alone(call), stay.choice) });
  }

  private close(stay: Stay, error: VoiceError | null) {
    if (stay.closing) return stay.closing;
    clearTimeout(stay.retry);
    // Invalidate pending requests and SDK callbacks before beginning async teardown.
    stay.attempt.controller.abort();
    // A subscriber may call leave again when it sees "disconnecting".
    stay.closing = this.release(stay.attempt, error).then((reason) => {
      this.current = null;
      this.update({ ...idle, error: reason });
    });
    this.update({ ...idle, phase: "disconnecting" });
    return stay.closing;
  }

  private async release(attempt: Attempt, error: VoiceError | null) {
    try {
      await attempt.engine?.leave();
    } catch (cause) {
      error ??= new VoiceError("control", cause);
    }
    return error;
  }

  private async choose(change: Partial<Pick<Choice, "micEnabled" | "deafened">>) {
    const stay = this.current;
    const { phase, call, busy } = this.state;
    if (!stay || !call || busy) return;
    const { choice, attempt } = stay;
    Object.assign(choice, change);
    if (phase === "connected") return this.follow(stay);

    this.update({ ...this.state, phase, call: withChoice(call, choice) });
    // Silence does not wait for the connection. Should it fail here, `follow` repeats it later.
    attempt.engine?.setDeafened(choice.deafened);
    if (!choice.micEnabled) void attempt.engine?.setMicEnabled(false).catch(() => {});
  }

  // Brings a connected engine in line with the choice.
  private async follow({ choice }: Stay) {
    const micDiffers = () => isMicEnabled(this.state.call) !== choice.micEnabled;
    const soundDiffers = () => this.state.call?.deafened !== choice.deafened;
    if (!micDiffers() && !soundDiffers()) return;
    await this.control(async (engine, signal) => {
      await this.setTalking(false);
      if (!signal.aborted && micDiffers()) await engine.setMicEnabled(choice.micEnabled);
      if (!signal.aborted && soundDiffers()) engine.setDeafened(choice.deafened);
    });
  }

  // The call comes back as the user sees it now. A microphone shown as switched off stays off.
  private remember({ choice }: Stay) {
    const { call } = this.state;
    if (!call) return;
    choice.micEnabled &&= isMicEnabled(call);
    choice.deafened = call.deafened;
  }

  private async control(
    action: (engine: VoiceEngine, signal: AbortSignal, stay: Stay) => Promise<void>,
  ) {
    const stay = this.current;
    const engine = stay?.attempt.engine;
    if (!stay || !engine || this.state.busy || this.state.phase !== "connected") return;
    const { signal } = stay.attempt.controller;
    this.update({ ...this.state, busy: true, error: null });
    if (signal.aborted) return;
    let error = null;
    try {
      await action(engine, signal, stay);
    } catch (cause) {
      error = asVoiceError(cause, "control");
    }
    if (signal.aborted) return;
    if (this.state.phase === "connected") this.remember(stay);
    this.update({ ...this.state, busy: false, error: error ?? this.state.error });
  }

  private update(state: VoiceSessionState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
