import type { Group, LobbyErrorCode } from "../../shared/protocol.generated";

export type { Group };

// Codes sent by the server plus failures detected by the client itself.
export type LobbyError = LobbyErrorCode | "invalid_code" | "connection" | "timeout";

export interface LobbySnapshot {
  readonly phase: "offline" | "connecting" | "online" | "reconnecting";
  readonly groups: readonly Group[];
  readonly error: LobbyError | null;
}

export interface Lobby {
  getSnapshot(): LobbySnapshot;
  subscribe(listener: () => void): () => void;
  connect(name: string, code: string): void;
  disconnect(): void;
  create(name: string): void;
  remove(id: string): void;
  clearError(): void;
  // The access code for the voice room of a listed group, available only while the lobby is online.
  // The voice module accepts it as an invitation, although nobody has to be invited to a group.
  voiceToken(id: string): string | undefined;
}
