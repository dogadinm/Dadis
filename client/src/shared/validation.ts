export const NAME_LIMIT = 32;
// Same as in server/core/src/lobby.rs. A client treats a longer list as an invalid message,
// so give everyone a new client before raising the limit on the server.
export const GROUP_LIMIT = 32;
// In a message of the chat. Same as in server/core/src/chat.rs.
export const TEXT_LIMIT = 2000;
const whitespace = /\p{White_Space}/u;

// Rust trims Unicode White_Space, which includes U+0085 and excludes U+FEFF.
// Also used for messages of the chat.
export function trimName(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && whitespace.test(value[start])) start++;
  while (end > start && whitespace.test(value[end - 1])) end--;
  return value.slice(start, end);
}

// The name shown to friends in the lobby. Callers trim it first when it comes from a form.
// Stricter than the server, which accepts U+007F-U+009F.
export function isValidNickname(value: string) {
  return !!value.trim() && Array.from(value).length <= NAME_LIMIT && !/\p{Cc}/u.test(value);
}

// The server rejects U+0000-U+001F in names of people, rooms and groups.
export function hasControlCharacters(value: string) {
  return Array.from(value).some((char) => char.charCodeAt(0) < 32);
}

// A trimmed message. Unlike a name it may have several lines.
export function isValidText(value: string) {
  const length = Array.from(value).length;
  return length > 0 && length <= TEXT_LIMIT && !hasControlCharacters(value.replace(/[\n\t]/g, ""));
}
