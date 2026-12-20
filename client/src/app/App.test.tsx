// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SettingsStore } from "../features/settings/SettingsStore";
import { VoiceError, VoiceSession } from "../voice";
import App from "./App";

afterEach(cleanup);

it("uses injected settings and stores only an accepted room and name", async () => {
  const saved = { server: "https://voice.test", room: "lobby", name: "Alex" };
  const settingsStore = {
    load: () => saved,
    saveServer: vi.fn(),
    saveLastRoom: vi.fn(),
  } satisfies SettingsStore;
  const request = vi
    .fn()
    .mockRejectedValueOnce(new VoiceError("accessDenied"))
    .mockResolvedValueOnce({ room: "Lobby", name: "Alex", url: "wss://media.test", token: "test" });
  const createSession = vi.fn(
    () =>
      new VoiceSession({
        access: { request },
        createEngine: (events) => ({
          async join() {
            events.onChange({
              phase: "connected",
              members: [],
              deafened: false,
              playbackBlocked: false,
            });
          },
          leave: vi.fn(),
          setMicEnabled: vi.fn(),
          setDeafened: vi.fn(),
          setUserVolume: vi.fn(),
          retryPlayback: vi.fn(),
        }),
      }),
  );

  render(
    <App
      defaultServer="https://default.test"
      settingsStore={settingsStore}
      createSession={createSession}
    />,
  );
  const join = () => fireEvent.click(screen.getByRole("button", { name: "Подключиться" }));
  join();
  expect((await screen.findByRole("alert")).textContent).toBe("Нет доступа к этой комнате.");
  expect(createSession).toHaveBeenCalledWith(saved.server);
  expect(request).toHaveBeenCalledWith(saved.room, saved.name, expect.any(AbortSignal));
  expect(settingsStore.saveLastRoom).not.toHaveBeenCalled();

  join();
  await waitFor(() => expect(settingsStore.saveLastRoom).toHaveBeenCalledWith("Lobby", "Alex"));
  expect(settingsStore.saveLastRoom).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).toBeNull();
});
