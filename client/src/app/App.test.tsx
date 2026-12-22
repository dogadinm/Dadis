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

function setup(requiresInvitation?: (server: string) => boolean) {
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
      requiresInvitation={requiresInvitation}
    />,
  );
  const join = () => fireEvent.click(screen.getByRole("button", { name: "Присоединиться" }));
  return { saved, settingsStore, request, createSession, join, connect, leave, unmount, session };
}

function openDialog(button: string | RegExp, field: string) {
  // JSDOM does not implement native modal dialogs.
  const input = screen.getByLabelText<HTMLInputElement>(field);
  const modal = input.closest("dialog")!;
  modal.showModal = () => {
    modal.open = true;
  };
  modal.close = () => {
    modal.open = false;
    fireEvent(modal, new Event("close"));
  };
  fireEvent.click(screen.getByRole("button", { name: button }));
  return input;
}

function invitationField() {
  return screen.getByLabelText<HTMLInputElement>("Код приглашения");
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
  expect(screen.queryByLabelText("Код приглашения")).toBeNull();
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

it("keeps the invitation private and requires a fresh code after a room change or leave", async () => {
  const { join, request, settingsStore } = setup(() => true);
  const field = invitationField();
  expect(field.type).toBe("password");
  expect(field.autocomplete).toBe("off");
  fireEvent.change(field, { target: { value: "   " } });
  join();
  expect(request).not.toHaveBeenCalled();

  fireEvent.change(field, { target: { value: "first" } });
  fireEvent.change(screen.getByLabelText("Комната"), { target: { value: "friends" } });
  expect(field.value).toBe("");
  fireEvent.change(field, { target: { value: "  second  " } });
  join();
  await screen.findByText("На связи");
  expect(request).toHaveBeenCalledWith("friends", "Alex", expect.any(AbortSignal), "second");
  expect(settingsStore.saveLastRoom).toHaveBeenCalledWith("friends", "Alex");
  fireEvent.click(screen.getByRole("button", { name: "Выйти" }));
  await screen.findByRole("button", { name: "Присоединиться" });
  expect(invitationField().value).toBe("");
});

it("discards invitations when changing servers and omits them on servers without a code", async () => {
  const { join, session } = setup((server) => server !== "https://local.test");
  const attempt = vi.spyOn(session, "join");
  async function changeServer(value: string) {
    const address = openDialog("Настройки", "Адрес сервера");
    fireEvent.change(address, { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(address.closest("dialog")!.open).toBe(false));
  }
  fireEvent.change(invitationField(), { target: { value: "private" } });
  await changeServer("https://other.test");
  expect(invitationField().value).toBe("");
  fireEvent.change(invitationField(), { target: { value: "other-private" } });
  await changeServer("https://local.test");
  expect(screen.queryByLabelText("Код приглашения")).toBeNull();
  join();
  await screen.findByText("На связи");
  expect(attempt.mock.calls[0][2]).not.toHaveProperty("invitation");
});

it("waits for the next room's invitation before leaving the current room", async () => {
  const { join, request, leave } = setup(() => true);
  fireEvent.change(invitationField(), { target: { value: "first" } });
  join();
  await screen.findByText("На связи");
  const room = openDialog(/Сменить комнату/, "Название комнаты");
  const field = invitationField();
  expect(field.value).toBe("");
  fireEvent.change(room, { target: { value: "other" } });
  fireEvent.change(field, { target: { value: "unused" } });
  fireEvent.change(room, { target: { value: "friends" } });
  expect(field.value).toBe("");
  const submit = screen.getByRole("button", { name: "Перейти" });
  fireEvent.change(field, { target: { value: " " } });
  fireEvent.click(submit);
  expect(leave).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "second" } });
  fireEvent.click(submit);
  await screen.findByRole("heading", { name: "friends" });
  await screen.findByText("На связи");
  expect(leave).toHaveBeenCalledOnce();
  expect(request).toHaveBeenLastCalledWith("friends", "Alex", expect.any(AbortSignal), "second");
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
  const input = openDialog(/Сменить комнату/, "Название комнаты");
  fireEvent.change(input, { target: { value: "other" } });
  fireEvent.click(screen.getByRole("button", { name: "Перейти" }));
  expect(leave).toHaveBeenCalledOnce();
  unmount();
  release();
  await session.leave();
  expect(request).toHaveBeenCalledOnce();
  expect(session.getSnapshot().phase).toBe("disconnected");
});
