import { ReconnectPolicy } from "../../../../shared/ReconnectPolicy";
import {
  VoiceError,
  type AudioRoute,
  type VoiceEngine,
  type VoiceEvents,
  type VoiceJoinOptions,
  type VoiceSnapshot,
} from "../../../../voice";
import { RtcMicrophone } from "./RtcMicrophone";
import { RtcPlayback } from "./RtcPlayback";
import { RtcSpeakers } from "./RtcSpeakers";
import type { CreateRtcTransport, RtcMember, RtcTransport } from "./RtcTransport";

export class RtcVoiceEngine implements VoiceEngine {
  private transport?: RtcTransport;
  private credentials?: { url: string; token: string };
  private phase?: VoiceSnapshot["phase"];
  private members: readonly RtcMember[] = [];
  private localId = "";
  private readonly playback = new RtcPlayback(() => this.publish());
  private readonly speakers = new RtcSpeakers(() => this.publish());
  private readonly mic = new RtcMicrophone(
    async (track) => {
      const current = this.transport;
      if (!current) throw new VoiceError("disconnected");
      await current.replace(track);
      if (current !== this.transport) throw new VoiceError("disconnected");
    },
    () => this.micChanged(),
    (error) => this.events.onError?.(error),
  );
  private readonly reconnect = new ReconnectPolicy();
  private retryTimer?: ReturnType<typeof setTimeout>;
  private closed = false;

  constructor(
    private readonly events: VoiceEvents,
    private readonly createTransport: CreateRtcTransport,
  ) {}

  async join(url: string, token: string, options: VoiceJoinOptions = { micEnabled: true }) {
    if (this.closed || this.credentials) throw new VoiceError("connection");
    this.credentials = { url, token };
    if (options.devices) await this.setDevices(options.devices);
    if (options.voiceThresholdDb !== undefined) await this.setVoiceActivation(options.voiceThresholdDb);
    await this.connect(options.micEnabled);
  }

  async leave() {
    this.closed = true;
    clearTimeout(this.retryTimer);
    this.credentials = undefined;
    this.phase = undefined;
    this.mic.close();
    this.detach();
    this.members = [];
  }

  setMicEnabled(enabled: boolean) {
    return this.mic.setMicEnabled(enabled);
  }

  setTalkHeld(held: boolean) {
    return this.mic.setTalkHeld(held);
  }

  setVoiceActivation(thresholdDb: number | null) {
    return this.mic.setVoiceActivation(thresholdDb);
  }

  async setDevices({ inputId, outputId }: AudioRoute) {
    const previous = this.playback.outputId;
    await this.playback.setOutput(outputId);
    if (this.closed) return;
    try {
      await this.mic.setInput(inputId);
    } catch (cause) {
      if (!this.closed) await this.playback.setOutput(previous);
      throw new VoiceError("devices", cause);
    }
  }

  setDeafened(on: boolean) {
    this.playback.setDeafened(on);
    this.publish();
  }

  setUserVolume(id: string, volume: number) {
    this.playback.setVolume(id, volume);
    this.publish();
  }

  retryPlayback() {
    return this.playback.retry();
  }

  private async connect(startMicrophone: boolean) {
    if (!this.credentials) return;
    const transport = this.createTransport({
      roster: (id, members) => {
        if (transport !== this.transport) return;
        const remaining = new Set(members.map((member) => member.id));
        for (const previous of this.members) {
          if (!remaining.has(previous.id)) {
            this.playback.forget(previous.id);
            this.speakers.forget(previous.id);
          }
        }
        this.localId = id;
        this.members = members;
        this.publish();
      },
      track: (id, track) => {
        if (transport !== this.transport || !this.members.some((member) => member.id === id)) return;
        this.playback.attach(id, track);
        this.speakers.watch(id, track);
      },
      disconnected: () => {
        if (transport !== this.transport) return;
        this.detach();
        // An in-flight join or retry handles its own failure.
        if (this.phase === "connected") {
          this.phase = "reconnecting";
          this.publish();
          this.retry();
        }
      },
    });
    this.transport = transport;
    await transport.connect(this.credentials.url, this.credentials.token);
    if (transport !== this.transport) throw new VoiceError("disconnected");
    if (startMicrophone) {
      await this.mic.setMicEnabled(true);
    } else if (this.mic.track) {
      // Reuse even a disabled track. Never reopen capture or unmute during a retry.
      await transport.replace(this.mic.track);
    }
    if (transport !== this.transport) throw new VoiceError("disconnected");
    this.reconnect.connected();
    this.phase = "connected";
    this.micChanged();
  }

  private detach() {
    const previous = this.transport;
    this.transport = undefined;
    previous?.close();
    this.playback.detachAll();
    this.speakers.clear();
  }

  private retry() {
    if (this.closed) return;
    const delay = this.reconnect.nextDelay();
    if (delay === undefined) {
      void this.leave();
      this.events.onDisconnected();
      return;
    }
    this.retryTimer = setTimeout(async () => {
      try {
        await this.connect(false);
      } catch {
        this.detach();
        this.retry();
      }
    }, delay);
  }

  private micChanged() {
    if (this.phase === "connected") {
      this.transport?.setMuted(!this.mic.enabled);
      this.speakers.watch(
        this.localId,
        this.mic.enabled && this.mic.voiceActive === undefined ? this.mic.track : undefined,
      );
    }
    this.publish();
  }

  private publish() {
    if (!this.phase) return;
    // Keep individual volumes for peers who are still present after a reconnect.
    const visible =
      this.phase === "reconnecting"
        ? this.members.filter((member) => member.id === this.localId)
        : this.members;
    const voiceActive = this.mic.voiceActive;
    this.events.onChange({
      phase: this.phase,
      deafened: this.playback.deafened,
      playbackBlocked: this.playback.blocked,
      voiceActive,
      members: visible.map(({ id, name, muted }) => {
        const isLocal = id === this.localId;
        const micOn = isLocal ? this.mic.enabled : !muted;
        return {
          id,
          name,
          isLocal,
          micOn,
          speaking:
            micOn && (isLocal && voiceActive !== undefined ? voiceActive : this.speakers.speaking(id)),
          volume: this.playback.volumeFor(id),
        };
      }),
    });
  }
}
