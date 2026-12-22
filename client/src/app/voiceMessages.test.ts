import { expect, it } from "vitest";
import { VoiceError } from "../voice";
import { errorMessage } from "./voiceMessages";

it("distinguishes capture permission from blocked audio playback", () => {
  const denial = new DOMException("Permission denied", "NotAllowedError");
  const mic = errorMessage(new VoiceError("microphone", denial));
  const playback = errorMessage(new VoiceError("playback", denial));
  expect(mic).toContain("доступ к микрофону");
  expect(playback).toContain("воспроизведение");
  expect(playback).not.toContain("микрофон");
});

it("does not display raw exceptions or misidentify an unknown failure as a microphone error", () => {
  const message = errorMessage(new DOMException("internal details", "NotAllowedError"));
  expect(message).not.toContain("internal details");
  expect(message).not.toContain("микрофон");
});

it("distinguishes an ICE timeout from an invitation or microphone error", () => {
  const message = errorMessage(new VoiceError("iceTimeout"), true);
  expect(message).toContain("сетевого маршрута");
  expect(message).not.toContain("приглашения");
});

it("formats validation limits only at the UI boundary", () => {
  expect(errorMessage(new VoiceError("nameTooLong"))).toContain("32");
  expect(errorMessage(new VoiceError("roomTooLong"))).toContain("64");
  expect(errorMessage(new VoiceError("missingFields"))).toContain("Укажите имя");
});
