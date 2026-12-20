import { describe, expect, it } from "vitest";
import { trimJoinValue, validateJoin } from "./validation";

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
