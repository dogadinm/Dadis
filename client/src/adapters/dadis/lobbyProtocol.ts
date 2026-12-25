import type {
  Call,
  ChatMessage,
  Group,
  LobbyErrorCode,
  LobbyEvent,
  Profile,
} from "../../shared/protocol.generated";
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

function isPerson(value: unknown): value is Profile {
  if (!value || typeof value !== "object") return false;
  const { id, name } = value as Partial<Profile>;
  return typeof id === "string" && typeof name === "string";
}

function isCall(value: unknown): value is Call {
  if (!value || typeof value !== "object") return false;
  const { group, people } = value as Partial<Call>;
  return typeof group === "string" && Array.isArray(people) && people.every(isPerson);
}

export function isMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== "object") return false;
  const { id, number, author, text, sent_at } = value as Partial<ChatMessage>;
  return (
    typeof id === "string" &&
    Number.isSafeInteger(number) &&
    isPerson(author) &&
    typeof text === "string" &&
    Number.isSafeInteger(sent_at)
  );
}

function isErrorCode(value: string): value is LobbyErrorCode {
  return Object.hasOwn(errorCodes, value);
}

// Returns undefined for anything that does not follow the protocol, and null for an event that
// only a newer version of Dadis knows.
export function parseEvent(data: unknown): LobbyEvent | null | undefined {
  if (typeof data !== "string") return;
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(data);
  } catch {
    return;
  }
  if (!message || typeof message !== "object") return;
  const { type, groups, calls, people, code, group, id } = message;
  switch (type) {
    case "groups":
      if (!Array.isArray(groups) || groups.length > GROUP_LIMIT || !groups.every(isGroup)) return;
      if (new Set(groups.map((group) => group.id)).size !== groups.length) return;
      return { type, groups: groups.map(({ id, name }) => ({ id, name })) };
    case "calls":
      if (!Array.isArray(calls) || !calls.every(isCall)) return;
      return { type, calls };
    case "online":
      if (!Array.isArray(people) || !people.every(isPerson)) return;
      return { type, people };
    case "error":
      if (typeof code !== "string") return;
      return { type, code: isErrorCode(code) ? code : "server" };
    case "message":
      if (typeof group !== "string" || !isMessage(message.message)) return;
      return { type, group, message: message.message };
    case "removed":
      if (typeof group !== "string" || typeof id !== "string") return;
      return { type, group, id };
    default:
      return typeof type === "string" ? null : undefined;
  }
}
