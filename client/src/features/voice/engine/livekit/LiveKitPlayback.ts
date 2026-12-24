import type { RemoteAudioTrack, RemoteTrack } from "livekit-client";
import type { VolumeStore } from "../../VolumeStore";
import { VolumeBoost } from "../playback/VolumeBoost";

interface Player {
  owner: string;
  track: RemoteAudioTrack;
  element: HTMLMediaElement;
}

// The server names every connection `<person>#<random suffix>`. Only the first part is permanent.
function personOf(identity: string) {
  const end = identity.lastIndexOf("#");
  return end < 0 ? identity : identity.slice(0, end);
}

// LiveKit can detach a track before firing TrackUnsubscribed. Keep the actual
// elements so we can remove them even after the SDK forgets about them.
export class LiveKitPlayback {
  private readonly players = new Map<RemoteTrack, Player>();
  private readonly boost = new VolumeBoost(() => this.applyVolumes());
  private muted = false;

  constructor(private readonly volumes: VolumeStore) {}

  get deafened() {
    return this.muted;
  }

  volumeFor(id: string) {
    return this.volumes.loadVolume(personOf(id));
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
    this.boost.release(player.element);
    track.detach(player.element);
    player.element.remove();
    this.players.delete(track);
  }

  setDeafened(on: boolean) {
    this.muted = on;
    this.applyVolumes();
  }

  setVolume(id: string, volume: number) {
    this.volumes.saveVolume(personOf(id), volume);
    // One person may be in the call from two computers.
    this.applyVolumes();
  }

  setOutput(id: string) {
    return this.boost.setOutput(id);
  }

  resume() {
    return this.boost.resume();
  }

  forget(id: string) {
    for (const player of this.players.values()) {
      if (player.owner === id) this.detach(player.track);
    }
  }

  clear() {
    for (const track of this.players.keys()) this.detach(track);
    this.boost.close();
  }

  private applyVolumes() {
    for (const player of this.players.values()) this.applyVolume(player);
  }

  private applyVolume(player: Player) {
    const volume = this.muted ? 0 : this.volumeFor(player.owner);
    this.boost.apply(player.element, volume, (plain) => player.track.setVolume(plain));
  }
}
