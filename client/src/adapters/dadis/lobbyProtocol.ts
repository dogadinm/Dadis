import type { ChatMessage, Group, LobbyErrorCode, LobbyEvent } from "../../shared/protocol.generated";
import { GROUP_LIMIT, hasControlCharacters, NAME_LIMIT } from "../../shared/validation";

// Changes in the chats of all groups.
export type ChatNews = Extract<LobbyEvent, { type: "message" | "removed" }>;

// The compiler requires this list to match the server's codes exactly.
const errorCodes: Record<LobbyErrorCode, true> = {
  invalid_name: true,
  duplicate: true,
  limit: true,
  missing: true,
  invalid_message: true,
  rate_limited: true,
  server: true,
};

// Names of participants and groups follow the same rule on the server.
export function isValidName(name: string) {
  const length = Array.from(name).length;
  return length > 0 && length <= NAME_LIMIT && !hasControlCharacters(name);
}

function isGroup(value: unknown): value is Group {
  return (
    !!value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.id) &&
    "name" in value &&
    typeof value.name === "string" &&
    value.name === value.name.trim() &&
    isValidName(value.name)
  );
}

export function isMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== "object") return false;
  const { id, number, author, text, sent_at } = value as Partial<ChatMessage>;
  return (
    typeof id === "string" &&
    Number.isSafeInteger(number) &&
    typeof author?.id === "string" &&
    typeof author.name === "string" &&
    typeof text === "string" &&
    Number.isSafeInteger(sent_at)
  );
}

function isErrorCode(value: unknown): value is LobbyErrorCode {
  return typeof value === "string" && Object.hasOwn(errorCodes, value);
}

// Returns undefined for anything that does not follow the protocol.
export function parseEvent(data: unknown): LobbyEvent | undefined {
  if (typeof data !== "string") return;
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(data);
  } catch {
    return;
  }
  if (!message || typeof message !== "object") return;
  const { type, groups, code, group, id } = message;
  if (
    type === "groups" &&
    Array.isArray(groups) &&
    groups.length <= GROUP_LIMIT &&
    groups.every(isGroup)
  ) {
    if (new Set(groups.map((group) => group.id)).size !== groups.length) return;
    return { type, groups: groups.map(({ id, name }) => ({ id, name })) };
  }
  if (type === "error" && isErrorCode(code)) return { type, code };
  if (typeof group !== "string") return;
  if (type === "message" && isMessage(message.message)) return { type, group, message: message.message };
  if (type === "removed" && typeof id === "string") return { type, group, id };
}
