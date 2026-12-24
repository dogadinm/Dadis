// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultAudio, type SettingsStore } from "../features/settings/SettingsStore";
import { VoiceError, VoiceSession, type RoomAccessProvider, type VoiceEngine } from "../voice";
import type { Account, AccountSnapshot } from "../features/account/Account";
import type { Lobby } from "../features/lobby/Lobby";
import type { AppUpdate, UpdateSnapshot } from "../features/update/AppUpdate";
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

function setup(
  requiresInvitation?: (server: string) => boolean,
  lobby?: Lobby,
  name = "Alex",
  account?: Account,
  update?: AppUpdate,
) {
  const saved = {
    audio: defaultAudio,
    accent: "lilac" as const,
    server: "https://voice.test",
    room: "lobby",
    name,
  };
  const settingsStore = {
    load: () => saved,
    saveName: vi.fn(),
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
      pinnedServer={!!lobby}
      createAccount={() => account}
      createLobby={() => lobby}
      update={update}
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

function friendsLobby() {
  const snapshot = {
    phase: "online" as const,
    groups: [{ id: "group-id", name: "Друзья" }],
    error: null,
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    connect: vi.fn(),
    disconnect: vi.fn(),
    clearError: vi.fn(),
    create: vi.fn(),
    remove: vi.fn(),
    voiceToken: () => "test-access",
  } satisfies Lobby;
}

it("opens only the pinned lobby, saves a guest name and waits for a group selection", async () => {
  const lobby = friendsLobby();
  const { settingsStore, request, createSession, connect, leave, unmount } = setup(
    () => true,
    lobby,
    "",
  );
  expect(createSession).toHaveBeenCalledWith("https://default.test");
  expect(lobby.connect).toHaveBeenCalledWith(expect.stringMatching(/^Гость \d{4}$/), "");
  expect(settingsStore.saveName).toHaveBeenCalledWith(lobby.connect.mock.calls[0][0]);
  expect(screen.queryByLabelText("Адрес сервера")).toBeNull();
  expect(screen.queryByLabelText("Код приглашения")).toBeNull();
  expect(request).not.toHaveBeenCalled();

  const nickname = openDialog("Настройки", "Никнейм");
  fireEvent.change(nickname, { target: { value: "  Миша  " } });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
  await waitFor(() => expect(settingsStore.saveName).toHaveBeenLastCalledWith("Миша"));
  expect(lobby.connect).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Микрофон при входе в группу" }));
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByText("На связи");
  expect(request).toHaveBeenCalledWith("group-id", "Миша", expect.any(AbortSignal), "test-access");
  expect(connect).toHaveBeenCalledWith("wss://media.test", "test", { micEnabled: false });
  expect(settingsStore.saveLastRoom).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Лобби" }));
  await screen.findByText("Выберите группу для разговора");
  expect(leave).toHaveBeenCalledOnce();
  expect(lobby.disconnect).not.toHaveBeenCalled();
  unmount();
  expect(lobby.disconnect).toHaveBeenCalledOnce();
});

it("retains a saved nickname and rejects a blank replacement", async () => {
  const lobby = friendsLobby();
  const { settingsStore } = setup(() => true, lobby);
  expect(lobby.connect).toHaveBeenCalledWith("Alex", "");
  const nickname = openDialog("Настройки", "Никнейм");
  expect(nickname.value).toBe("Alex");
  fireEvent.change(nickname, { target: { value: "   " } });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
  expect((await screen.findByRole("alert")).textContent).toContain("никнейм");
  expect(settingsStore.saveName).toHaveBeenCalledOnce();
});

function friendsAccount(phase: AccountSnapshot["phase"]) {
  let state: AccountSnapshot = { phase, name: "Вася", fresh: false, error: null };
  const listeners = new Set<() => void>();
  function update(changes: Partial<AccountSnapshot>) {
    state = { ...state, ...changes };
    act(() => listeners.forEach((listener) => listener()));
  }
  const account = {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open: vi.fn(),
    close: vi.fn(),
    create: vi.fn(),
    signIn: vi.fn(),
    check: vi.fn(),
    rename: vi.fn<Account["rename"]>(),
    replaceKey: vi.fn<Account["replaceKey"]>(),
    signOut: vi.fn(),
    confirmKey: vi.fn(),
    clearError: vi.fn(),
    key: () => "DADIS-KEY",
    token: () => "u1.device",
  } satisfies Account;
  return { account, update };
}

it("opens the lobby under the name of the account and closes it after signing out", async () => {
  const lobby = friendsLobby();
  const { account, update } = friendsAccount("signed-out");
  const { settingsStore, unmount } = setup(() => true, lobby, "Гость 1234", account);
  expect(account.open).toHaveBeenCalledOnce();
  expect(lobby.connect).not.toHaveBeenCalled();
  // A name generated by an older version is not suggested.
  expect(screen.getByLabelText<HTMLInputElement>("Ваше имя").value).toBe("");

  update({ phase: "signed-in" });
  expect(lobby.connect).toHaveBeenCalledExactlyOnceWith("Вася", "");
  const nickname = openDialog("Настройки", "Никнейм");
  expect(nickname.value).toBe("Вася");
  account.rename.mockResolvedValueOnce("name_taken");
  fireEvent.change(nickname, { target: { value: "Петя" } });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
  expect((await screen.findByRole("alert")).textContent).toContain("уже занято");
  expect(account.rename).toHaveBeenCalledExactlyOnceWith("Петя");
  expect(settingsStore.saveName).not.toHaveBeenCalled();

  update({ phase: "signed-out", error: "signed_out" });
  expect(lobby.disconnect).toHaveBeenCalledOnce();
  expect(screen.getByRole("heading", { name: "Добро пожаловать" })).toBeTruthy();
  unmount();
  expect(account.close).toHaveBeenCalledOnce();
});

it("checks the account when the lobby does not let this computer in", () => {
  const snapshot = { phase: "offline" as const, groups: [], error: "connection" as const };
  const lobby = { ...friendsLobby(), getSnapshot: () => snapshot };
  const { account } = friendsAccount("signed-in");
  setup(() => true, lobby, "Alex", account);
  expect(account.check).toHaveBeenCalledOnce();
});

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

it("opens the lobby only after the check for updates at the start", () => {
  const lobby = friendsLobby();
  let state: UpdateSnapshot = { starting: true, version: null, progress: null, failed: false };
  let changed = () => {};
  const update: AppUpdate = {
    getSnapshot: () => state,
    subscribe: (listener) => {
      changed = listener;
      return () => {};
    },
    open: vi.fn(),
    close: vi.fn(),
    install: vi.fn(),
  };
  setup(() => true, lobby, "Alex", undefined, update);
  expect(update.open).toHaveBeenCalledOnce();
  expect(screen.getByRole("status").textContent).toContain("Проверяем обновления");
  expect(lobby.connect).not.toHaveBeenCalled();

  act(() => {
    state = { ...state, starting: false };
    changed();
  });
  expect(lobby.connect).toHaveBeenCalledOnce();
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
