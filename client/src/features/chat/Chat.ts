import type { ChatErrorCode, Profile } from "../../shared/protocol.generated";

// Codes sent by the server plus failures detected by the client itself.
export type ChatError = ChatErrorCode | "network" | "unsupported";

export interface ChatItem {
  readonly id: string;
  readonly author: Profile;
  readonly text: string;
  // Milliseconds since 1970.
  readonly sentAt: number;
  readonly own: boolean;
  readonly state: "sent" | "sending" | "failed";
}

export interface ChatSnapshot {
  // The group whose chat is open. Without one nothing below matters.
  readonly group?: string;
  readonly phase: "loading" | "ready" | "failed";
  // From old to new, with the messages that are still being sent at the end.
  readonly items: readonly ChatItem[];
  // The server has older messages.
  readonly more: boolean;
  readonly loadingOlder: boolean;
  readonly error: ChatError | null;
}

// The chat of one group at a time. Reading it does not require to be in the call.
export interface Chat {
  getSnapshot(): ChatSnapshot;
  subscribe(listener: () => void): () => void;
  open(group: string): void;
  close(): void;
  // Read the open chat again after a failure.
  reload(): void;
  loadOlder(): void;
  send(text: string): void;
  // Send a failed message once more, or give it up.
  resend(id: string): void;
  discard(id: string): void;
  remove(id: string): void;
}
