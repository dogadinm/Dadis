// Keep LiveKit-specific room and track handling behind the voice engine interface.
// The UI receives participant, speaker and disconnection events through callbacks.

import { Room, RoomEvent, Track } from "https://cdn.jsdelivr.net/npm/livekit-client@2.23.0/+esm";

export class LiveKitEngine {
  constructor() {
    this.room = null;
    this.deafened = false;
    this.volumes = new Map(); // Participant identity to playback volume (0 to 1)

    // Use no-op callbacks until the UI registers its handlers.
    this.onParticipantsChanged = () => {};
    this.onSpeakingChanged = () => {};
    this.onDisconnected = () => {};
  }

  async join(url, token) {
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

    const update = () => this.#emitParticipants();

    room
      // Attach each remote audio track to an audio element for playback.
      .on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
        if (track.kind === Track.Kind.Audio) {
          document.body.appendChild(track.attach());
          this.#applyVolume(participant);
        }
      })
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        track.detach().forEach((el) => el.remove());
      })
      .on(RoomEvent.ParticipantConnected, update)
      .on(RoomEvent.ParticipantDisconnected, update)
      .on(RoomEvent.TrackMuted, update)
      .on(RoomEvent.TrackUnmuted, update)
      .on(RoomEvent.LocalTrackPublished, update)
      .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        this.onSpeakingChanged(new Set(speakers.map((p) => p.identity)));
      })
      .on(RoomEvent.Disconnected, () => {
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

  async setMicEnabled(on) {
    await this.room?.localParticipant.setMicrophoneEnabled(on);
    this.#emitParticipants();
  }

  // Silence all remote tracks without losing individual volume settings.
  setDeafened(on) {
    this.deafened = on;
    this.room?.remoteParticipants.forEach((p) => this.#applyVolume(p));
  }

  setUserVolume(id, volume) {
    this.volumes.set(id, volume);
    const p = this.room?.remoteParticipants.get(id);
    if (p) this.#applyVolume(p);
  }

  getUserVolume(id) {
    return this.volumes.get(id) ?? 1;
  }

  #applyVolume(participant) {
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
