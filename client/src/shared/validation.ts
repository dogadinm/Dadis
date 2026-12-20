export const NAME_LIMIT = 32;
export const ROOM_LIMIT = 64;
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
