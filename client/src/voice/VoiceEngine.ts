import type { VoiceError } from "./VoiceError";

// Quiet people can be made twice as loud.
export const MAX_VOLUME = 2;

export interface ParticipantInfo {
  readonly id: string;
  readonly name: string;
  readonly isLocal: boolean;
  readonly micOn: boolean;
  readonly speaking: boolean;
  // From 0 to MAX_VOLUME, where 1 is the original volume.
  readonly volume: number;
}

export interface VoiceSnapshot {
  readonly phase: "connected" | "reconnecting";
  readonly members: readonly ParticipantInfo[];
  readonly deafened: boolean;
  readonly playbackBlocked: boolean;
  // Present in level-triggered mode. micOn remains the user's mute switch.
  readonly voiceActive?: boolean;
}

export interface VoiceEvents {
  onChange(snapshot: VoiceSnapshot): void;
  onDisconnected(): void;
  onError?(error: VoiceError): void;
}

export interface AudioRoute {
  readonly inputId: string;
  readonly outputId: string;
}

export interface VoiceJoinOptions {
  readonly devices?: AudioRoute;
  readonly voiceThresholdDb?: number;
  // When false, skip microphone capture entirely until explicitly enabled.
  readonly micEnabled: boolean;
}

// One instance owns one connection attempt, including its media and callbacks.
export interface VoiceEngine {
  // Publish the initial snapshot before resolving a successful join.
  join(url: string, token: string, options?: VoiceJoinOptions): Promise<void>;
  leave(): Promise<void>;
  setMicEnabled(enabled: boolean): Promise<void>;
  setTalkHeld?(held: boolean): Promise<void>;
  setVoiceActivation?(thresholdDb: number | null): Promise<void>;
  setDevices?(devices: AudioRoute): Promise<void>;
  setDeafened(deafened: boolean): void;
  setUserVolume(id: string, volume: number): void;
  retryPlayback(): Promise<void>;
}

export type CreateVoiceEngine = (events: VoiceEvents) => VoiceEngine;
