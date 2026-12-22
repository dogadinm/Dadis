export interface RtcMember {
  readonly id: string;
  readonly name: string;
  readonly muted: boolean;
}

export interface RtcTransportEvents {
  roster(localId: string, members: readonly RtcMember[]): void;
  track(id: string, track: MediaStreamTrack): void;
  disconnected(): void;
}

// One signaling connection. The engine owns capture, remote playback and retries.
export interface RtcTransport {
  // Resolve only after receiving a roster that includes the local participant.
  connect(url: string, token: string): Promise<void>;
  replace(track: MediaStreamTrack | null): Promise<void>;
  setMuted(muted: boolean): void;
  close(): void;
}

export type CreateRtcTransport = (events: RtcTransportEvents) => RtcTransport;
