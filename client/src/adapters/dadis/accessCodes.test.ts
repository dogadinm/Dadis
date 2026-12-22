import { expect, it } from "vitest";
import { isVoiceToken, lobbyToken } from "./accessCodes";

const invitation = "v1.2000000000." + "a".repeat(43);

it("turns only a well-formed lobby code into a token", () => {
  expect(lobbyToken("test-lobby-code_1234")).toBe("l1.test-lobby-code_1234");
  expect(lobbyToken("a".repeat(64))).toBe("l1." + "a".repeat(64));
  for (const code of ["", "a".repeat(15), "a".repeat(65), "code with spaces 1", "a".repeat(16) + "\n"]) {
    expect(lobbyToken(code)).toBeUndefined();
  }
});

it("opens a voice room with a lobby token or an invitation", () => {
  expect(isVoiceToken(lobbyToken("test-lobby-code_1234")!)).toBe(true);
  expect(isVoiceToken(invitation)).toBe(true);
  for (const token of ["test-lobby-code_1234", "l1.short", "l2." + "a".repeat(16), invitation + "a"]) {
    expect(isVoiceToken(token)).toBe(false);
  }
});
