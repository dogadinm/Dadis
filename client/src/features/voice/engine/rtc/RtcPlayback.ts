import { VoiceError } from "../../../../voice";
import { VolumeBoost } from "../playback/VolumeBoost";

interface Player {
  audio: HTMLAudioElement;
  blocked: boolean;
}

// The transport owns remote tracks. This class owns only playback and output routing.
export class RtcPlayback {
  private readonly players = new Map<string, Player>();
  private readonly volumes = new Map<string, number>();
  private readonly boost = new VolumeBoost(() => this.applyVolumes());
  private muted = false;
  private sink = "";

  constructor(private readonly onChange: () => void) {}

  get deafened() {
    return this.muted;
  }

  get blocked() {
    return [...this.players.values()].some((player) => player.blocked);
  }

  get outputId() {
    return this.sink;
  }

  volumeFor(id: string) {
    return this.volumes.get(id) ?? 1;
  }

  attach(id: string, track: MediaStreamTrack) {
    this.detach(id);
    const audio = new Audio();
    audio.srcObject = new MediaStream([track]);
    const player = { audio, blocked: false };
    this.players.set(id, player);
    this.applyVolume(id, audio);
    document.body.appendChild(audio);
    void this.play(id, player);
  }

  forget(id: string) {
    this.detach(id);
    this.volumes.delete(id);
  }

  detachAll() {
    for (const id of this.players.keys()) this.detach(id);
    this.boost.close();
  }

  setDeafened(on: boolean) {
    this.muted = on;
    this.applyVolumes();
  }

  setVolume(id: string, volume: number) {
    this.volumes.set(id, volume);
    const player = this.players.get(id);
    if (player) this.applyVolume(id, player.audio);
  }

  async setOutput(id: string) {
    const previous = this.sink;
    if (id === previous) return;
    this.sink = id;
    try {
      if (!this.players.size) await new Audio().setSinkId(id);
      for (const { audio } of this.players.values()) await audio.setSinkId(id);
      await this.boost.setOutput(id);
    } catch (reason) {
      this.sink = previous;
      await Promise.allSettled(
        [...this.players.values()].map(async ({ audio }) => {
          if (audio.sinkId !== previous) await audio.setSinkId(previous);
        }),
      );
      throw new VoiceError("devices", reason);
    }
  }

  async retry() {
    await Promise.all([...this.players].map(([id, player]) => this.play(id, player)));
    await this.boost.resume();
    if (this.blocked) throw new VoiceError("playback");
  }

  private applyVolumes() {
    for (const [id, player] of this.players) this.applyVolume(id, player.audio);
  }

  private applyVolume(id: string, audio: HTMLAudioElement) {
    this.boost.apply(audio, this.muted ? 0 : this.volumeFor(id), (plain) => {
      audio.volume = plain;
    });
  }

  private async play(id: string, player: Player) {
    const { audio } = player;
    let blocked = false;
    try {
      if (this.sink && audio.sinkId !== this.sink) await audio.setSinkId(this.sink);
      if (this.players.get(id) !== player) return;
      await audio.play();
    } catch {
      blocked = true;
    }
    if (this.players.get(id) !== player || player.blocked === blocked) return;
    player.blocked = blocked;
    this.onChange();
  }

  private detach(id: string) {
    const player = this.players.get(id);
    if (!player) return;
    this.players.delete(id);
    this.boost.release(player.audio);
    player.audio.pause();
    player.audio.srcObject = null;
    player.audio.remove();
  }
}
