import type { Room } from "livekit-client";
import {
  VoiceError,
  type AudioRoute,
  type VoiceEngine,
  type VoiceEvents,
  type VoiceJoinOptions,
} from "../../../../voice";
import type { ConnectionMonitor } from "../../../diagnostics/Diagnostics";
import type { VolumeStore } from "../../VolumeStore";
import { LiveKitMicrophone } from "./LiveKitMicrophone";
import { LiveKitPeers } from "./LiveKitPeers";
import { LiveKitPlayback } from "./LiveKitPlayback";

type DeviceKind = "audioinput" | "audiooutput";

async function switchDevice(room: Room, kind: DeviceKind, id: string) {
  // Browsers without a "default" input return the actual ID even on a successful
  // fallback. Only explicit inputs require an exact match.
  if (kind === "audioinput" && !id) {
    await room.switchActiveDevice(kind, "default", false);
    return;
  }
  if (!(await room.switchActiveDevice(kind, id))) {
    throw new Error(`The selected ${kind} was not applied`);
  }
}

export class LiveKitEngine implements VoiceEngine {
  private readonly events: VoiceEvents;
  private readonly audio: LiveKitPlayback;
  private readonly peers: LiveKitPeers;
  private room: Room | null = null;
  private devices: AudioRoute = { inputId: "", outputId: "" };
  private mic?: LiveKitMicrophone;
  private closed = false;
  private ready = false;

  constructor(events: VoiceEvents, volumes: VolumeStore, monitor?: ConnectionMonitor) {
    this.events = events;
    this.audio = new LiveKitPlayback(volumes);
    this.peers = new LiveKitPeers(monitor);
  }

  async join(
    url: string,
    token: string,
    { micEnabled, devices, voiceThresholdDb }: VoiceJoinOptions = { micEnabled: true },
  ) {
    const sdk = await import("livekit-client");
    if (this.closed) return;

    const room = new sdk.Room({
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.room = room;
    this.mic = new LiveKitMicrophone(
      room.localParticipant,
      () => this.publish(),
      (error) => this.events.onError?.(error),
    );
    this.listen(room, sdk);
    // Set routing before the first remote track attaches or local capture starts.
    if (devices) await this.setDevices(devices);
    if (this.closed) return;
    await room.connect(url, token);
    if (this.closed) return;

    if (voiceThresholdDb !== undefined) await this.setVoiceActivation(voiceThresholdDb);
    if (micEnabled) await this.setMicEnabled(true);
    if (this.closed) return;
    try {
      await room.startAudio();
    } catch (cause) {
      // The SDK marks blocked playback before rejecting. Keep the room open
      // so a user gesture can retry playback without reacquiring the mic.
      if (room.canPlaybackAudio) throw new VoiceError("playback", cause);
    }
    if (this.closed) return;
    this.ready = true;
    this.publish();
  }

  async leave() {
    const room = this.room;
    this.close();
    await room?.disconnect();
  }

  async setMicEnabled(enabled: boolean) {
    await this.mic?.setMicEnabled(enabled);
    this.publish();
  }

  async setVoiceActivation(thresholdDb: number | null) {
    await this.mic?.setVoiceActivation(thresholdDb);
    this.publish();
  }

  async setTalkHeld(held: boolean) {
    await this.mic?.setTalkHeld(held);
    this.publish();
  }

  async setDevices(devices: AudioRoute) {
    const room = this.room;
    if (!room) return;
    const rollback: Array<() => Promise<void>> = [];
    try {
      // Check the output first so a rejected sink never interrupts capture.
      // LiveKit defers changing a muted input until the user next unmutes.
      for (const [kind, key] of [
        ["audiooutput", "outputId"],
        ["audioinput", "inputId"],
      ] as const) {
        const previous = this.devices[key];
        if (previous === devices[key]) continue;
        // A failed switch can already have stopped the old track or changed some sinks.
        const route = async (id: string) => {
          await switchDevice(room, kind, id);
          if (kind === "audiooutput") await this.audio.setOutput(id);
        };
        rollback.push(() => route(previous));
        await route(devices[key]);
        if (this.closed) return;
      }
      this.devices = { ...devices };
    } catch (cause) {
      if (this.closed) return;
      await Promise.allSettled(rollback.map((restore) => restore()));
      throw new VoiceError("devices", cause);
    }
  }

  setDeafened(on: boolean) {
    this.audio.setDeafened(on);
    this.publish();
  }

  setUserVolume(id: string, volume: number) {
    this.audio.setVolume(id, volume);
    this.publish();
  }

  async retryPlayback() {
    try {
      await this.room?.startAudio();
      await this.audio.resume();
    } catch (cause) {
      throw new VoiceError("playback", cause);
    }
    this.publish();
  }

  private close() {
    this.closed = true;
    this.mic?.close();
    this.mic = undefined;
    this.room = null;
    this.audio.clear();
  }

  private listen(room: Room, { RoomEvent, RemoteAudioTrack }: typeof import("livekit-client")) {
    const update = () => this.publish();
    room
      .on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
        if (this.closed || !(track instanceof RemoteAudioTrack)) return;
        this.audio.attach(track, participant.identity);
        update();
      })
      .on(RoomEvent.TrackUnsubscribed, (track) => this.audio.detach(track))
      .on(RoomEvent.ParticipantConnected, update)
      .on(RoomEvent.ParticipantDisconnected, (participant) => {
        this.audio.forget(participant.identity);
        update();
      })
      .on(RoomEvent.TrackMuted, update)
      .on(RoomEvent.TrackUnmuted, update)
      .on(RoomEvent.TrackPublished, update)
      .on(RoomEvent.TrackUnpublished, update)
      // LocalTrackUnpublished is not here on purpose. The SDK removes the microphone for a moment
      // when it restores or closes the connection, but the user has not switched it off.
      .on(RoomEvent.LocalTrackPublished, update)
      .on(RoomEvent.ActiveSpeakersChanged, update)
      .on(RoomEvent.AudioPlaybackStatusChanged, update)
      .on(RoomEvent.ConnectionStateChanged, () => {
        if (!this.closed) this.peers.report(room);
        update();
      })
      .on(RoomEvent.Disconnected, () => {
        if (this.closed) return;
        this.close();
        this.events.onDisconnected();
      });
  }

  private publish() {
    const room = this.room;
    if (!room || this.closed || !this.ready || room.state === "disconnected") return;
    const participants = [room.localParticipant, ...room.remoteParticipants.values()];
    // Server speaker events can lag behind the local gate after a pause.
    const voiceActive = this.mic?.voiceActive;
    this.events.onChange({
      phase: room.state === "connected" ? "connected" : "reconnecting",
      deafened: this.audio.deafened,
      playbackBlocked: !room.canPlaybackAudio,
      voiceActive,
      members: participants.map((participant) => ({
        id: participant.identity,
        name: participant.name || participant.identity,
        isLocal: participant === room.localParticipant,
        micOn: participant.isMicrophoneEnabled,
        speaking:
          participant === room.localParticipant && voiceActive !== undefined
            ? voiceActive
            : participant.isSpeaking,
        volume: this.audio.volumeFor(participant.identity),
      })),
    });
  }
}
