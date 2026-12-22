export type VoiceErrorKind =
  | "network"
  | "invalidInput"
  | "missingFields"
  | "nameTooLong"
  | "roomTooLong"
  | "accessDenied"
  | "server"
  | "invalidResponse"
  | "microphone"
  | "activation"
  | "devices"
  | "playback"
  | "iceTimeout"
  | "connection"
  | "disconnected"
  | "control";

export class VoiceError extends Error {
  readonly kind: VoiceErrorKind;
  readonly status?: number;

  constructor(kind: VoiceErrorKind, cause?: unknown, status?: number) {
    super(kind, { cause });
    this.name = "VoiceError";
    this.kind = kind;
    this.status = status;
  }
}
