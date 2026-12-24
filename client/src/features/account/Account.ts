import type { AccountErrorCode } from "../../shared/protocol.generated";

// Codes sent by the server plus failures detected by the client itself.
export type AccountError = AccountErrorCode | "network" | "storage";

export interface AccountSnapshot {
  // Signing in takes a moment only once. Later this computer is signed in from the start.
  readonly phase: "loading" | "signed-out" | "signing-in" | "signed-in";
  readonly name: string;
  // The account has just been created, and its key was not shown yet.
  readonly fresh: boolean;
  readonly error: AccountError | null;
}

// Who the user is. Everything else needs only the name and the token.
export interface Account {
  getSnapshot(): AccountSnapshot;
  subscribe(listener: () => void): () => void;
  open(): void;
  close(): void;
  create(name: string, lobbyCode: string): void;
  signIn(key: string, lobbyCode: string): void;
  // Asks the server whether this computer is still signed in, and under which name.
  check(): void;
  // Both return what went wrong.
  rename(name: string): Promise<AccountError | null>;
  replaceKey(): Promise<AccountError | null>;
  signOut(): void;
  // The user has seen the key of a new account.
  confirmKey(): void;
  clearError(): void;
  // Credentials stay out of the snapshot. The key is for people, the token for servers.
  key(): string | undefined;
  token(): string | undefined;
}
