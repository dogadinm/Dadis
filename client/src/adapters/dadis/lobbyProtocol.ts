import type { Group, LobbyErrorCode, LobbyEvent } from "../../shared/protocol.generated";
import { GROUP_LIMIT, hasControlCharacters, NAME_LIMIT } from "../../shared/validation";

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
  const { type, groups, code } = message;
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
}
