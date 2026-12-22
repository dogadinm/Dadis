import { VOICE_PROTOCOL } from "../../../../shared/protocol.generated";
import { isLocalHost } from "../../../../shared/serverUrl";
import { VoiceError, type VoiceErrorKind } from "../../../../voice";
import type { ConnectionMonitor } from "../../../diagnostics/Diagnostics";
import type { RtcTransport, RtcTransportEvents } from "../RtcTransport";
import { parseEvent, type Command, type Member, type Reply } from "./protocol";

const defaultRtc: RTCConfiguration = { iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] };
const timeoutMs = 20_000;
const iceGraceMs = 500;
const mappedOrRelayCandidate = /^a=candidate:.* typ (?:srflx|relay)\b/m;

export class DadisTransport implements RtcTransport {
  private socket?: WebSocket;
  private localId?: string;
  private joined = false;
  private closed = false;
  private welcome?: () => void;
  private reply?: (message: Reply) => void;
  private cancel?: (error: VoiceError) => void;
  private heartbeat?: ReturnType<typeof setInterval>;
  private queue = Promise.resolve();
  private tx?: RTCPeerConnection;
  private rx?: RTCPeerConnection;
  private sender?: RTCRtpSender;
  private stage = "join";
  private muted = true;
  private reportedMuted = true;
  // Include queued subscribers so a repeated roster cannot enqueue a second offer.
  private readonly subscriptions = new Set<string>();
  private readonly sources = new Map<string, string>();
  private readonly tracks = new Map<string, MediaStreamTrack>();
  private readonly peerTimeouts = new Map<RTCPeerConnection, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly events: RtcTransportEvents,
    private rtc?: RTCConfiguration,
    private readonly monitor?: ConnectionMonitor,
  ) {}

  connect(url: string, token: string) {
    if (this.closed || this.socket) return Promise.reject(new VoiceError("connection"));
    // A ready publisher in the initial roster must wait for the handshake to settle.
    const opening = this.open(url, token);
    this.queue = opening.catch(() => this.close());
    return opening;
  }

  private async open(url: string, token: string) {
    try {
      const endpoint = new URL(url);
      if (endpoint.protocol === "ws:" && isLocalHost(endpoint.hostname)) this.rtc ??= { iceServers: [] };
      const socket = new WebSocket(url, [VOICE_PROTOCOL, token]);
      this.socket = socket;
      let alive = true;
      // A browser always follows a socket error with a close event, which has the reason.
      socket.onclose = (event) =>
        this.fail(undefined, `socket closed ${event?.code ?? ""} ${event?.reason ?? ""}`.trim());
      socket.onmessage = ({ data }) => {
        if (this.closed) return;
        alive = true;
        if (data === "pong") return;
        try {
          this.receive(data);
        } catch {
          this.fail(new VoiceError("invalidResponse"), "unexpected server message");
        }
      };
      await this.step(
        () =>
          new Promise<void>((resolve) => {
            this.welcome = resolve;
          }),
      );
      if (this.closed) throw new VoiceError("disconnected");
      this.joined = true;
      this.heartbeat = setInterval(() => {
        if (!alive) return this.fail(undefined, "heartbeat timeout");
        if (this.reply) return;
        alive = false;
        try {
          socket.send("ping");
        } catch {
          this.fail(undefined, "heartbeat not sent");
        }
      }, 25_000);
    } catch (error) {
      // A WebSocket constructor error can contain the invitation subprotocol.
      throw error instanceof VoiceError ? error : new VoiceError("connection");
    }
  }

  replace(track: MediaStreamTrack | null): Promise<void> {
    return this.enqueue(async () => {
      const sender = this.sender;
      if (sender) {
        this.stage = "replace";
        await this.step(() => sender.replaceTrack(track));
      } else if (track) await this.publish(track);
    });
  }

  setMuted(muted: boolean) {
    if (muted === this.muted) return;
    this.muted = muted;
    if (this.sender && !this.closed) void this.enqueue(() => this.reportMute());
  }

  close() {
    this.shutdown(new VoiceError("disconnected"));
  }

  private shutdown(error: VoiceError) {
    if (this.closed) return;
    this.closed = true;
    this.cancel?.(error);
    this.welcome = undefined;
    this.reply = undefined;
    clearInterval(this.heartbeat);
    for (const timeout of this.peerTimeouts.values()) clearTimeout(timeout);
    if (this.socket) {
      this.socket.onclose = this.socket.onmessage = null;
      this.socket.close();
    }
    for (const track of this.tracks.values()) track.stop();
    this.tracks.clear();
    this.sources.clear();
    this.subscriptions.clear();
    this.tx?.close();
    this.rx?.close();
  }

  private fail(error = new VoiceError("connection"), reason: string) {
    if (this.closed) return;
    this.monitor?.failed(reason);
    this.shutdown(error);
    if (this.joined) this.events.disconnected();
  }

  // The server accepts one negotiation at a time, including the answer to an offer.
  private enqueue(task: () => void | Promise<void>): Promise<void> {
    const operation = this.queue.then(async () => {
      if (this.closed || !this.joined) throw new VoiceError("disconnected");
      try {
        await task();
      } catch (error) {
        throw error instanceof VoiceError ? error : new VoiceError("connection", error);
      }
    });
    // This also handles rejection for background subscriptions and mute updates.
    this.queue = operation.catch((error: VoiceError) => {
      const cause = error.cause instanceof Error ? error.cause.name : error.kind;
      this.fail(undefined, `${cause} during ${this.stage}`);
    });
    return operation;
  }

  // The WebRTC APIs cannot abort an SDP operation. Only continue a live attempt.
  private async step<T>(
    perform: () => Promise<T>,
    timeoutKind: VoiceErrorKind = "connection",
  ): Promise<T> {
    if (this.closed) throw new VoiceError("disconnected");
    const timeout = setTimeout(
      () => this.fail(new VoiceError(timeoutKind), `${timeoutKind} timeout during ${this.stage}`),
      timeoutMs,
    );
    try {
      const value = await Promise.race([
        new Promise<never>((_, reject) => {
          this.cancel = reject;
        }),
        perform(),
      ]);
      if (this.closed) throw new VoiceError("disconnected");
      return value;
    } finally {
      clearTimeout(timeout);
      this.cancel = undefined;
    }
  }

  private receive(data: unknown) {
    const event = parseEvent(data);
    // A participant leaving before the subscription is normal.
    if (event.type === "error" && event.code !== "unavailable")
      this.monitor?.failed("server replied " + event.code);
    if (event.type === "welcome" && !this.localId) {
      this.localId = event.id;
      this.monitor?.joined(event.id);
    } else if (event.type === "members" && this.localId) {
      const id = this.localId;
      if (!event.members.some((member) => member.id === id)) throw new VoiceError("invalidResponse");
      this.events.roster(id, event.members);
      if (this.closed) return;
      this.welcome?.();
      this.welcome = undefined;
      this.updateSubscriptions(event.members);
    } else if (event.type !== "members" && event.type !== "welcome" && this.reply) {
      this.reply(event);
      this.reply = undefined;
    } else throw new VoiceError("invalidResponse");
  }

  private send(command: Command) {
    if (this.closed || !this.socket) throw new VoiceError("disconnected");
    this.socket.send(JSON.stringify(command));
  }

  private request(command: Command) {
    return this.step(
      () =>
        new Promise<Reply>((resolve) => {
          this.reply = resolve;
          this.send(command);
        }),
    );
  }

  private updateSubscriptions(members: readonly Member[]) {
    const ready = new Set(
      members.filter((member) => member.ready && member.id !== this.localId).map((member) => member.id),
    );
    for (const id of this.subscriptions) {
      if (ready.has(id)) continue;
      this.subscriptions.delete(id);
      this.tracks.get(id)?.stop();
      this.tracks.delete(id);
    }
    for (const [mid, id] of this.sources) {
      if (!ready.has(id)) this.sources.delete(mid);
    }
    for (const id of ready) {
      if (this.subscriptions.has(id)) continue;
      this.subscriptions.add(id);
      void this.enqueue(() => {
        if (this.subscriptions.has(id)) return this.subscribe(id);
      });
    }
  }

  private async publish(track: MediaStreamTrack) {
    this.stage = "publish";
    const tx = this.createPeer();
    this.tx = tx;
    const transceiver = tx.addTransceiver(track, { direction: "sendonly" });
    const offer = await this.step(() => tx.createOffer());
    const sdp = await this.localSdp(tx, offer);
    if (!transceiver.mid) throw new VoiceError("connection");
    const answer = await this.request({ type: "publish", mid: transceiver.mid, sdp });
    if (answer.type !== "published") throw new VoiceError("invalidResponse");
    await this.step(() => tx.setRemoteDescription({ type: "answer", sdp: answer.sdp }));
    await this.connected(tx);
    this.sender = transceiver.sender;
    this.send({ type: "ready" });
    this.reportMute();
  }

  private reportMute() {
    if (this.reportedMuted === this.muted) return;
    this.send({ type: "mute", muted: this.muted });
    this.reportedMuted = this.muted;
  }

  private async subscribe(id: string) {
    this.stage = "subscribe";
    const offer = await this.request({ type: "subscribe", id });
    if (offer.type === "error" && offer.code === "unavailable") return;
    if (offer.type !== "offer" || offer.id !== id) throw new VoiceError("invalidResponse");

    const rx = (this.rx ??= this.createReceiver());
    if (this.subscriptions.has(id)) this.sources.set(offer.mid, id);
    await this.step(() => rx.setRemoteDescription({ type: "offer", sdp: offer.sdp }));
    const answer = await this.step(() => rx.createAnswer());
    const sdp = await this.localSdp(rx, answer);
    const reply = await this.request({ type: "answer", sdp });
    if (reply.type !== "subscribed") throw new VoiceError("invalidResponse");
    await this.connected(rx);
  }

  private createReceiver() {
    const rx = this.createPeer();
    rx.ontrack = ({ track, transceiver }) => {
      const source = transceiver.mid && this.sources.get(transceiver.mid);
      if (this.closed || !source || !this.subscriptions.has(source) || track.kind !== "audio") {
        track.stop();
        return;
      }
      const previous = this.tracks.get(source);
      if (previous === track) return;
      previous?.stop();
      this.tracks.set(source, track);
      this.events.track(source, track);
    };
    return rx;
  }

  private createPeer() {
    if (this.closed) throw new VoiceError("disconnected");
    const peer = new RTCPeerConnection(this.rtc ?? defaultRtc);
    this.monitor?.peer(peer);
    peer.onconnectionstatechange = () => {
      if (this.closed) return;
      clearTimeout(this.peerTimeouts.get(peer));
      if (peer.connectionState === "failed" || peer.connectionState === "closed")
        this.fail(undefined, "media connection " + peer.connectionState);
      else if (peer.connectionState === "disconnected") {
        this.peerTimeouts.set(
          peer,
          setTimeout(() => this.fail(undefined, "media connection lost"), timeoutMs),
        );
      }
    };
    return peer;
  }

  private async connected(peer: RTCPeerConnection) {
    if (peer.connectionState === "connected") return;
    const listeners = new AbortController();
    const listen = () =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (peer.connectionState === "connected") resolve();
        };
        peer.addEventListener("connectionstatechange", check, { signal: listeners.signal });
      });
    try {
      await this.step(listen);
    } finally {
      listeners.abort();
    }
  }

  private async gatherIce(peer: RTCPeerConnection) {
    if (peer.iceGatheringState === "complete") return;
    const listeners = new AbortController();
    let grace: ReturnType<typeof setTimeout> | undefined;
    const listen = () =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (peer.iceGatheringState === "complete") return resolve();
          // WebView2 may keep probing other interfaces long after STUN succeeds.
          // Only start the grace period once the SDP we can send includes a candidate.
          if (grace === undefined && mappedOrRelayCandidate.test(peer.localDescription?.sdp ?? "")) {
            grace = setTimeout(resolve, iceGraceMs);
          }
        };
        peer.addEventListener("icegatheringstatechange", check, { signal: listeners.signal });
        peer.addEventListener("icecandidate", check, { signal: listeners.signal });
        // A reused receiver may already have candidates and emit no new events.
        check();
      });
    try {
      await this.step(listen, "iceTimeout");
    } finally {
      clearTimeout(grace);
      listeners.abort();
    }
  }

  private async localSdp(peer: RTCPeerConnection, description: RTCSessionDescriptionInit) {
    await this.step(() => peer.setLocalDescription(description));
    await this.gatherIce(peer);
    const sdp = peer.localDescription?.sdp;
    if (!sdp) throw new VoiceError("connection");
    return sdp;
  }
}
