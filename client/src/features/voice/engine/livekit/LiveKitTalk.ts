import type { LocalParticipant, LocalTrack } from "livekit-client";

export function publishedMicrophone(participant: LocalParticipant) {
  return Array.from(participant.audioTrackPublications.values()).find(
    (publication) => publication.source === "microphone",
  )?.audioTrack;
}

// A key release must take effect even if a permission prompt or publication is pending.
export class LiveKitTalk {
  private readonly participant: LocalParticipant;
  private active?: LocalTrack;
  private publishing?: LocalTrack;
  private press?: symbol;
  private tail = Promise.resolve();
  private closed = false;

  constructor(participant: LocalParticipant) {
    this.participant = participant;
  }

  setHeld(held: boolean) {
    if (this.closed) return Promise.resolve();
    const press = held ? Symbol() : undefined;
    this.press = press;
    if (!press) {
      if (!this.active) return Promise.resolve();
      this.active.mediaStreamTrack.enabled = false;
    }
    const operation = this.tail.then(async () => {
      if (this.closed) return;
      if (press) {
        if (this.press === press) await this.start(press);
      } else {
        await this.active?.mute();
        this.active = undefined;
      }
    });
    this.tail = operation.catch(() => {});
    return operation;
  }

  close() {
    this.closed = true;
    this.press = undefined;
    this.publishing?.stop();
    if (this.active) this.active.mediaStreamTrack.enabled = false;
  }

  private async start(press: symbol) {
    const participant = this.participant;
    let track: LocalTrack | undefined = publishedMicrophone(participant);
    if (!track) {
      [track] = await participant.createTracks({ audio: true, video: false });
      if (!track) throw new Error("No microphone track");
      if (this.press !== press) return track.stop();
      this.publishing = track;
      try {
        // Keep the new track silent until the server has acknowledged publication.
        await track.mute();
        if (this.closed) return;
        if (this.press !== press) return track.stop();
        await participant.publishTrack(track);
      } catch (error) {
        if (!this.closed) track.stop();
        throw error;
      } finally {
        this.publishing = undefined;
      }
    }
    if (this.press !== press) return;
    this.active = track;
    try {
      await track.unmute();
    } catch (error) {
      // A failed device restart must never leave a partially enabled track.
      track.mediaStreamTrack.enabled = false;
      try {
        await track.mute();
      } catch {
        track.stop();
      }
      this.active = undefined;
      throw error;
    } finally {
      // Unmuting may have replaced the underlying device after a headset switch.
      if (this.press !== press) track.mediaStreamTrack.enabled = false;
      if (this.closed) track.stop();
    }
  }
}
