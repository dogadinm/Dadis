export interface Group {
  readonly id: string;
  readonly name: string;
}

export type LobbyError =
  | "invalid_name"
  | "duplicate"
  | "limit"
  | "missing"
  | "invalid_message"
  | "rate_limited"
  | "server"
  | "invalid_code"
  | "connection"
  | "timeout";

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
  voiceToken(id: string): string | undefined;
}
