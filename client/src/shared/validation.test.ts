import { describe, expect, it } from "vitest";
import { hasControlCharacters, isValidNickname, trimJoinValue, validateJoin } from "./validation";

it("trims Unicode whitespace using the same character set as Rust", () => {
  expect(trimJoinValue(" \u0085А\u0085Б\u0085 ")).toBe("А\u0085Б");
  expect(trimJoinValue(" \uFEFFА\uFEFF ")).toBe("\uFEFFА\uFEFF");
  expect(validateJoin("\u0085", "Аня")).toBeTruthy();
  expect(validateJoin("игры", "\uFEFF" + "a".repeat(32))).toBe("nameTooLong");
});

describe("validateJoin", () => {
  it("counts Unicode code points after trimming, like the Rust endpoint", () => {
    const name = "🎧".repeat(32);
    const room = "🎮".repeat(64);
    expect(validateJoin(` ${room} `, ` ${name} `)).toBeNull();
    expect(validateJoin(room, name + "a")).toBe("nameTooLong");
    expect(validateJoin(room + "b", name)).toBe("roomTooLong");
  });

  it("rejects a blank name or room", () => {
    expect(validateJoin("игры", "   ")).toBeTruthy();
    expect(validateJoin("\t", "Аня")).toBeTruthy();
  });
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
