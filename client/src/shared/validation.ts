export const NAME_LIMIT = 32;
export const ROOM_LIMIT = 64;
// Same as in server/core/src/lobby.rs. A client treats a longer list as an invalid message,
// so give everyone a new client before raising the limit on the server.
export const GROUP_LIMIT = 32;
const whitespace = /\p{White_Space}/u;

// Rust trims Unicode White_Space, which includes U+0085 and excludes U+FEFF.
export function trimJoinValue(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && whitespace.test(value[start])) start++;
  while (end > start && whitespace.test(value[end - 1])) end--;
  return value.slice(start, end);
}

export function validateJoin(room: string, name: string) {
  const trimmedRoom = trimJoinValue(room);
  const trimmedName = trimJoinValue(name);
  if (!trimmedRoom || !trimmedName) return "missingFields";

  // Match Rust's chars().count() after trimming, even for emoji encoded as two UTF-16 units.
  if (Array.from(trimmedName).length > NAME_LIMIT) {
    return "nameTooLong";
  }
  if (Array.from(trimmedRoom).length > ROOM_LIMIT) {
    return "roomTooLong";
  }
  return null;
}

// The name shown to friends in the lobby. Callers trim it first when it comes from a form.
// Stricter than the server, which accepts U+007F-U+009F.
export function isValidNickname(value: string) {
  return !!value.trim() && Array.from(value).length <= NAME_LIMIT && !/\p{Cc}/u.test(value);
}

// The Worker rejects U+0000-U+001F in names of people, rooms and groups.
export function hasControlCharacters(value: string) {
  return Array.from(value).some((char) => char.charCodeAt(0) < 32);
}
