import { expect, it } from "vitest";
import { hasControlCharacters, isValidNickname, isValidText, trimName } from "./validation";

it("trims Unicode whitespace using the same character set as Rust", () => {
  expect(trimName(" \u0085А\u0085Б\u0085 ")).toBe("А\u0085Б");
  expect(trimName(" \uFEFFА\uFEFF ")).toBe("\uFEFFА\uFEFF");
});

it("accepts a nickname of 1 to 32 characters without control characters", () => {
  expect(isValidNickname("Миша 🎧")).toBe(true);
  expect(isValidNickname("🎧".repeat(32))).toBe(true);
  for (const name of ["", "  ", "🎧".repeat(33), "a\nb", "a\u0085b"]) {
    expect(isValidNickname(name)).toBe(false);
  }
});

it("finds only the control characters that Dadis servers reject", () => {
  expect(hasControlCharacters("a\tb")).toBe(true);
  expect(hasControlCharacters("a\u0000")).toBe(true);
  expect(hasControlCharacters("Игры \u007F\u0085 🎮")).toBe(false);
});

it("accepts a message with several lines up to 2000 characters", () => {
  for (const text of ["a", "a\n\tb", "🎧".repeat(2000)]) expect(isValidText(text)).toBe(true);
  for (const text of ["", "a\0b", "a\r\nb", "a".repeat(2001)]) expect(isValidText(text)).toBe(false);
});
