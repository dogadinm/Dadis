// Keep LiveKit-specific room and track handling behind the voice engine interface.
// The UI receives participant, speaker and disconnection events through callbacks.

import type { Room, RemoteParticipant, RemoteTrack } from "livekit-client";

export interface ParticipantInfo {
  id: string;
  name: string;
  isLocal: boolean;
  micOn: boolean;
}

export class LiveKitEngine {
  private room: Room | null = null;
  private deafened = false;
  private readonly volumes = new Map<string, number>();

  onParticipantsChanged: (participants: ParticipantInfo[]) => void = () => {};
  onSpeakingChanged: (identities: Set<string>) => void = () => {};
  onDisconnected: () => void = () => {};

  async join(url: string, token: string) {
    // Load the media SDK only after the server has granted room access.
    const { Room, RoomEvent, Track } = await import("livekit-client");
    const room = new Room({
      adaptiveStream: true, // Match incoming video quality to the display size.
      dynacast: true, // Pause video layers that have no subscribers.
      audioCaptureDefaults: {
        echoCancellation: true, // Suppress speaker echo.
        noiseSuppression: true, // Reduce background noise.
        autoGainControl: true, // Adjust microphone gain automatically.
      },
    });
    this.room = room;
    this.deafened = false;
    this.volumes.clear();

    // LiveKit can detach a track before TrackUnsubscribed is delivered.
    // Keep ownership of the elements so they always leave the DOM with the room.
    const players = new Map<RemoteTrack, HTMLMediaElement>();
    const removePlayer = (track: RemoteTrack) => {
      const player = players.get(track);
      if (!player) return;
      track.detach(player);
      player.remove();
      players.delete(track);
    };
    const update = () => this.#emitParticipants();

    room
      // Attach each remote audio track to an audio element for playback.
      .on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
        if (this.room !== room || track.kind !== Track.Kind.Audio) return;
        removePlayer(track);
        const player = track.attach();
        players.set(track, player);
        document.body.appendChild(player);
        this.#applyVolume(participant);
        update();
      })
      .on(RoomEvent.TrackUnsubscribed, removePlayer)
      .on(RoomEvent.ParticipantConnected, update)
      .on(RoomEvent.ParticipantDisconnected, (participant) => {
        this.volumes.delete(participant.identity);
        update();
      })
      .on(RoomEvent.TrackMuted, update)
      .on(RoomEvent.TrackUnmuted, update)
      .on(RoomEvent.LocalTrackPublished, update)
      .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        this.onSpeakingChanged(new Set(speakers.map((p) => p.identity)));
      })
      .on(RoomEvent.Disconnected, () => {
        for (const track of players.keys()) removePlayer(track);
        if (this.room !== room) return;
        this.room = null;
        this.onDisconnected();
      });

    await room.connect(url, token);
    await room.localParticipant.setMicrophoneEnabled(true);
    await room.startAudio(); // Enable audio playback in the browser.
    update();
  }

  async leave() {
    await this.room?.disconnect();
    this.room = null;
  }

  async setMicEnabled(on: boolean) {
    await this.room?.localParticipant.setMicrophoneEnabled(on);
    this.#emitParticipants();
  }

  // Silence all remote tracks without losing individual volume settings.
  setDeafened(on: boolean) {
    this.deafened = on;
    this.room?.remoteParticipants.forEach((p) => this.#applyVolume(p));
  }

  setUserVolume(id: string, volume: number) {
    this.volumes.set(id, volume);
    const p = this.room?.remoteParticipants.get(id);
    if (p) this.#applyVolume(p);
  }

  getUserVolume(id: string) {
    return this.volumes.get(id) ?? 1;
  }

  #applyVolume(participant: RemoteParticipant) {
    participant.setVolume(this.deafened ? 0 : this.getUserVolume(participant.identity));
  }

  #emitParticipants() {
    const room = this.room;
    if (!room) return;
    const all = [room.localParticipant, ...room.remoteParticipants.values()];
    this.onParticipantsChanged(
      all.map((p) => ({
        id: p.identity,
        name: p.name || p.identity,
        isLocal: p === room.localParticipant,
        micOn: p.isMicrophoneEnabled,
      })),
    );
  }
}
