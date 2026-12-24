export type VoiceErrorKind =
  | "network"
  | "invalidInput"
  | "accessDenied"
  | "server"
  | "invalidResponse"
  | "microphone"
  | "activation"
  | "devices"
  | "playback"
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
