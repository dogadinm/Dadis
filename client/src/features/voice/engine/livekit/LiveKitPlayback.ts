import type { RemoteAudioTrack, RemoteTrack } from "livekit-client";

interface Player {
  owner: string;
  track: RemoteAudioTrack;
  element: HTMLMediaElement;
}

// LiveKit can detach a track before firing TrackUnsubscribed. Keep the actual
// elements so we can remove them even after the SDK forgets about them.
export class LiveKitPlayback {
  private readonly players = new Map<RemoteTrack, Player>();
  private readonly volumes = new Map<string, number>();
  private muted = false;

  get deafened() {
    return this.muted;
  }

  volumeFor(id: string) {
    return this.volumes.get(id) ?? 1;
  }

  attach(track: RemoteAudioTrack, owner: string) {
    this.detach(track);
    const player = { owner, track, element: track.attach() };
    this.players.set(track, player);
    this.applyVolume(player);
    document.body.appendChild(player.element);
  }

  detach(track: RemoteTrack) {
    const player = this.players.get(track);
    if (!player) return;
    track.detach(player.element);
    player.element.remove();
    this.players.delete(track);
  }

  setDeafened(on: boolean) {
    this.muted = on;
    for (const player of this.players.values()) this.applyVolume(player);
  }

  setVolume(id: string, volume: number) {
    this.volumes.set(id, volume);
    for (const player of this.players.values()) {
      if (player.owner === id) this.applyVolume(player);
    }
  }

  forget(id: string) {
    this.volumes.delete(id);
    for (const player of this.players.values()) {
      if (player.owner === id) this.detach(player.track);
    }
  }

  clear() {
    for (const track of this.players.keys()) this.detach(track);
    this.volumes.clear();
  }

  private applyVolume(player: Player) {
    player.track.setVolume(this.muted ? 0 : this.volumeFor(player.owner));
  }
}
