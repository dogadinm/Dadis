import type { Call, Group, LobbyErrorCode, Profile } from "../../shared/protocol.generated";

export type { Call, Group, Profile };

// Codes sent by the server plus failures detected by the client itself.
export type LobbyError = LobbyErrorCode | "signed_out" | "connection" | "timeout";

export interface LobbySnapshot {
  readonly phase: "offline" | "connecting" | "online" | "reconnecting";
  readonly groups: readonly Group[];
  // Who is in the calls right now. Empty while the lobby has no connection.
  readonly calls: readonly Call[];
  // Everyone who has Dadis open, also those in a call. Empty while the lobby has no connection.
  readonly online: readonly Profile[];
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
