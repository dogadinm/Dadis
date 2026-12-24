import type { Group, LobbyErrorCode } from "../../shared/protocol.generated";

export type { Group };

// Codes sent by the server plus failures detected by the client itself.
export type LobbyError = LobbyErrorCode | "signed_out" | "connection" | "timeout";

export interface LobbySnapshot {
  readonly phase: "offline" | "connecting" | "online" | "reconnecting";
  readonly groups: readonly Group[];
  readonly error: LobbyError | null;
}

export interface Lobby {
  getSnapshot(): LobbySnapshot;
  subscribe(listener: () => void): () => void;
  connect(name: string): void;
  disconnect(): void;
  create(name: string): void;
  remove(id: string): void;
  // The access code for the voice room of a listed group, available only while the lobby is online.
  voiceToken(id: string): string | undefined;
}
