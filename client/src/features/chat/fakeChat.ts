import { vi } from "vitest";
import type { Chat, ChatItem, ChatSnapshot } from "./Chat";

const closed: ChatSnapshot = {
  phase: "ready",
  items: [],
  more: false,
  loadingOlder: false,
  error: null,
};

export function item(id: string, changes: Partial<ChatItem> = {}): ChatItem {
  const author = { id: "petya", name: "Петя" };
  return { id, author, text: id, sentAt: 0, own: false, state: "sent", ...changes };
}

// A chat for tests of the interface. It opens and closes at once and only records the rest.
export function fakeChat(content: Partial<ChatSnapshot> = {}) {
  let state = closed;
  const listeners = new Set<() => void>();
  function update(next: ChatSnapshot) {
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open: vi.fn((group: string) => update({ ...closed, ...content, group })),
    close: vi.fn(() => update(closed)),
    reload: vi.fn(),
    loadOlder: vi.fn(),
    send: vi.fn(),
    resend: vi.fn(),
    discard: vi.fn(),
    remove: vi.fn(),
  } satisfies Chat;
}
