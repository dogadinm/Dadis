import { expect, it } from "vitest";
import { lobbyToken } from "./accessCodes";

it("turns only a well-formed lobby code into a token", () => {
  expect(lobbyToken("test-lobby-code_1234")).toBe("l1.test-lobby-code_1234");
  expect(lobbyToken("a".repeat(64))).toBe("l1." + "a".repeat(64));
  for (const code of ["", "a".repeat(15), "a".repeat(65), "code with spaces 1", "a".repeat(16) + "\n"]) {
    expect(lobbyToken(code)).toBeUndefined();
  }
});
