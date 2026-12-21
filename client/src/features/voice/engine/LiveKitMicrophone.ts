import type { LocalAudioTrack, LocalParticipant } from "livekit-client";
import { normalizeThresholdDb } from "../../../shared/activation";
import { VoiceError } from "../../../voice";
import { LiveKitTalk } from "./LiveKitTalk";
import { VoiceProcessor } from "./VoiceProcessor";

function microphone(participant: LocalParticipant) {
  return Array.from(participant.audioTrackPublications.values()).find(
    (publication) => publication.source === "microphone",
  )?.audioTrack;
}

export class LiveKitMicrophone {
  private readonly participant: LocalParticipant;
  private readonly onChange: () => void;
  private readonly onError: (error: VoiceError) => void;
  private readonly talk: LiveKitTalk;
  private activation?: VoiceProcessor;
  private pendingMic?: LocalAudioTrack;
  private closed = false;

  constructor(
    participant: LocalParticipant,
    onChange: () => void,
    onError: (error: VoiceError) => void,
  ) {
    this.participant = participant;
    this.onChange = onChange;
    this.onError = onError;
    this.talk = new LiveKitTalk(participant);
  }

  get voiceActive() {
    if (!this.activation) return undefined;
    return this.participant.isMicrophoneEnabled && this.activation.active;
  }

  close() {
    this.closed = true;
    this.talk.close();
    this.pendingMic?.stop();
    void this.activation?.destroy();
  }

  async setTalkHeld(held: boolean) {
    if (!this.closed && !this.activation) await this.talk.setHeld(held);
  }

  async setMicEnabled(enabled: boolean) {
    if (this.closed) return;
    const participant = this.participant;
    try {
      if (enabled && this.activation) {
        await this.enableActivatedMic(this.activation);
      } else {
        this.activation?.setEnabled(false);
        const publication = await participant.setMicrophoneEnabled(enabled);
        // A permission prompt can outlive the room that requested it.
        if (this.closed) publication?.track?.stop();
      }
    } catch (cause) {
      if (cause instanceof VoiceError) throw cause;
      throw new VoiceError("microphone", cause);
    }
  }

  private async enableActivatedMic(processor: VoiceProcessor) {
    const participant = this.participant;
    const existing = microphone(participant);
    // Attach before publishing. A failed or delayed processor must not send raw audio.
    const track =
      existing ??
      (await participant.createTracks({ audio: true, video: false })).find(
        (candidate): candidate is LocalAudioTrack => candidate.kind === "audio",
      );
    if (!track) throw new VoiceError("microphone");
    if (this.closed) return track.stop();
    if (!existing) this.pendingMic = track;
    try {
      if (
        track.getProcessor() !== processor ||
        processor.failed ||
        processor.processedTrack?.readyState !== "live"
      ) {
        if (existing && !track.isMuted) await track.mute();
        if (this.closed) return;
        await this.attachProcessor(track, processor);
      }
      if (this.closed) return;
      if (!existing) await participant.publishTrack(track);
      else if (track.isMuted) await track.unmute();
      if (processor.failed) throw new VoiceError("activation");
      if (!this.closed) processor.setEnabled(true);
    } catch (cause) {
      if (!existing) track.stop();
      throw cause;
    } finally {
      this.pendingMic = undefined;
    }
  }

  private async attachProcessor(track: LocalAudioTrack, processor: VoiceProcessor) {
    try {
      await track.setProcessor(processor);
      if (processor.processedTrack?.readyState !== "live") throw new Error("Missing processed audio");
    } catch (cause) {
      await processor.destroy();
      throw new VoiceError("activation", cause);
    }
  }

  async setVoiceActivation(thresholdDb: number | null) {
    if (this.closed) return;
    const participant = this.participant;
    if (thresholdDb === null) {
      if (!this.activation) return;
      const track = microphone(participant);
      if (track && !track.isMuted) await track.mute();
      this.activation.setEnabled(false);
      if (track && track.getProcessor() === this.activation) await track.stopProcessor();
      this.activation = undefined;
    } else if (this.activation) {
      this.activation.setThreshold(normalizeThresholdDb(thresholdDb));
    } else {
      const processor = new VoiceProcessor(normalizeThresholdDb(thresholdDb), this.onChange, () => {
        if (this.closed || this.activation !== processor) return;
        this.onError(new VoiceError("activation"));
        void this.setMicEnabled(false).catch(() => this.onError(new VoiceError("microphone")));
      });
      const track = microphone(participant);
      if (track && !track.isMuted) {
        // Stop sending open audio before loading the level gate.
        await track.mute();
        if (this.closed) return;
        try {
          await this.attachProcessor(track, processor);
          if (this.closed) return processor.destroy();
          await track.unmute();
          if (this.closed) return processor.destroy();
          processor.setEnabled(true);
        } catch (reason) {
          if (track.isMuted && track.getProcessor() === processor) await track.stopProcessor();
          throw reason;
        }
      }
      this.activation = processor;
    }
  }
}
