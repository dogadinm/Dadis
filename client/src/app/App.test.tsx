// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultAudio, type SettingsStore } from "../features/settings/SettingsStore";
import { VoiceError, VoiceSession, type RoomAccessProvider, type VoiceEngine } from "../voice";
import App from "./App";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup() {
  const saved = {
    audio: defaultAudio,
    accent: "lilac" as const,
    server: "https://voice.test",
    room: "lobby",
    name: "Alex",
  };
  const settingsStore = {
    load: () => saved,
    saveServer: vi.fn(),
    saveAccent: vi.fn(),
    saveAudio: vi.fn(),
    saveLastRoom: vi.fn(),
  } satisfies SettingsStore;
  const request = vi.fn<RoomAccessProvider["request"]>(async (room, name) => ({
    room,
    name,
    url: "wss://media.test",
    token: "test",
  }));
  const connect = vi.fn<VoiceEngine["join"]>();
  const leave = vi.fn<VoiceEngine["leave"]>();
  const session = new VoiceSession({
    access: { request },
    createEngine: (events) => ({
      async join(url, token, options) {
        await connect(url, token, options);
        events.onChange({
          phase: "connected",
          members: [
            {
              id: "local",
              name: saved.name,
              isLocal: true,
              micOn: options?.micEnabled ?? true,
              speaking: false,
              volume: 1,
            },
          ],
          deafened: false,
          playbackBlocked: false,
        });
      },
      leave,
      setMicEnabled: vi.fn(),
      setDeafened: vi.fn(),
      setUserVolume: vi.fn(),
      retryPlayback: vi.fn(),
    }),
  });
  const createSession = vi.fn(() => session);
  const { unmount } = render(
    <App
      devices={{
        supportsOutput: true,
        list: async () => ({ inputs: [], outputs: [] }),
        watch: () => () => {},
        monitor: vi.fn(),
        playTest: vi.fn(),
      }}
      shortcut={{ global: false, listen: () => () => {} }}
      defaultServer="https://default.test"
      settingsStore={settingsStore}
      createSession={createSession}
    />,
  );
  const join = () => fireEvent.click(screen.getByRole("button", { name: "Присоединиться" }));
  return { saved, settingsStore, request, createSession, join, connect, leave, unmount, session };
}

it("uses injected settings and stores only an accepted room and name", async () => {
  const { saved, settingsStore, request, createSession, join } = setup();
  request
    .mockRejectedValueOnce(new VoiceError("accessDenied"))
    .mockResolvedValueOnce({ room: "Lobby", name: "Alex", url: "wss://media.test", token: "test" });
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

it("previews only the local user and can join without requesting capture", async () => {
  const { join, connect, request } = setup();
  fireEvent.change(screen.getByLabelText("Ваше имя"), { target: { value: "  Саша  " } });
  fireEvent.change(screen.getByLabelText("Комната"), { target: { value: "  Друзья  " } });
  expect(screen.getByRole("heading", { name: "Друзья" })).toBeTruthy();
  expect(screen.getByText("Саша")).toBeTruthy();
  expect(screen.queryByRole("list")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Выключить микрофон перед входом" }));
  expect(request).not.toHaveBeenCalled();
  join();
  await screen.findByText("На связи");
  expect(connect).toHaveBeenCalledWith("wss://media.test", "test", { micEnabled: false });
  expect(screen.getByRole("button", { name: "Микрофон" }).getAttribute("aria-pressed")).toBe("false");
});

it("does not enter a new room when unmounted while leaving the old one", async () => {
  const { join, leave, unmount, request, session } = setup();
  let release!: () => void;
  leave.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  join();
  await screen.findByText("На связи");
  // JSDOM does not implement native modal dialogs.
  const input = screen.getByLabelText("Название комнаты");
  const modal = input.closest("dialog")!;
  modal.showModal = () => {
    modal.open = true;
  };
  modal.close = () => {
    modal.open = false;
  };
  fireEvent.click(screen.getByRole("button", { name: /Сменить комнату/ }));
  fireEvent.change(input, { target: { value: "other" } });
  fireEvent.click(screen.getByRole("button", { name: "Перейти" }));
  expect(leave).toHaveBeenCalledOnce();
  unmount();
  release();
  await session.leave();
  expect(request).toHaveBeenCalledOnce();
  expect(session.getSnapshot().phase).toBe("disconnected");
});
