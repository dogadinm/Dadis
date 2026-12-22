import { expect, it } from "vitest";
import { DadisVoiceAccess } from "./DadisVoiceAccess";

const token = "v1.2000000000." + "a".repeat(43);

it("keeps the invitation out of the URL and encodes both fields", async () => {
  const provider = new DadisVoiceAccess("https://voice.example.org");
  const grant = await provider.request(
    " Игры & чай ",
    " A+B ",
    new AbortController().signal,
    " " + token,
  );
  const url = new URL(grant.url);
  expect(url.origin + url.pathname).toBe("wss://voice.example.org/v1/voice");
  expect([...url.searchParams]).toEqual([
    ["room", "Игры & чай"],
    ["name", "A+B"],
  ]);
  expect(grant.token).toBe(token);
  expect(grant.url).not.toContain(token);
});

it("validates the invitation, inputs and cancellation before opening a socket", async () => {
  const provider = new DadisVoiceAccess("http://localhost:8787");
  const controller = new AbortController();
  const { signal } = controller;
  expect((await provider.request("a", "b", signal, token)).url).toMatch(/^ws:\/\/localhost:8787\//);
  await expect(provider.request("a", "b", signal)).rejects.toMatchObject({ kind: "accessDenied" });
  await expect(provider.request("a", "b", signal, "x,y")).rejects.toMatchObject({
    kind: "accessDenied",
  });
  await expect(provider.request("a\nb", "b", signal, token)).rejects.toMatchObject({
    kind: "invalidInput",
  });
  controller.abort();
  await expect(provider.request("a", "b", signal, token)).rejects.toMatchObject({ name: "AbortError" });
});
