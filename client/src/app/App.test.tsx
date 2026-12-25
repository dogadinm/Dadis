// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  defaultAudio,
  type AudioSettings,
  type SettingsStore,
} from "../features/settings/SettingsStore";
import { VoiceError, VoiceSession, type RoomAccessProvider, type VoiceEngine } from "../voice";
import type { Account, AccountSnapshot } from "../features/account/Account";
import { fakeChat } from "../features/chat/fakeChat";
import type { Lobby } from "../features/lobby/Lobby";
import type { AppUpdate, UpdateSnapshot } from "../features/update/AppUpdate";
import type { Shortcuts } from "../features/voice/Shortcuts";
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

function setup({
  lobby = friendsLobby(),
  account = friendsAccount("signed-in").account,
  audio = defaultAudio,
  chatOpen = false,
  update,
}: {
  lobby?: Lobby;
  account?: Account;
  audio?: AudioSettings;
  chatOpen?: boolean;
  update?: AppUpdate;
} = {}) {
  const listen = vi.fn<Shortcuts["listen"]>(() => () => {});
  const shortcuts = { global: false, listen };
  const settingsStore = {
    load: () => ({ audio, accent: "lilac", chatOpen }),
    saveAccent: vi.fn(),
    saveAudio: vi.fn(),
    saveChatOpen: vi.fn(),
  } satisfies SettingsStore;
  const request = vi.fn<RoomAccessProvider["request"]>(async (room, name) => ({
    room,
    name,
    url: "wss://media.test",
    token: "test",
  }));
  const connect = vi.fn<VoiceEngine["join"]>();
  const leave = vi.fn<VoiceEngine["leave"]>(async () => {});
  let disconnect = () => {};
  const session = new VoiceSession({
    access: { request },
    rejoin: { connected() {}, nextDelay: () => 0, reset() {} },
    createEngine: (events) => {
      disconnect = events.onDisconnected;
      const show = (micOn: boolean) =>
        events.onChange({
          phase: "connected",
          members: [{ id: "local", name: "Вася", isLocal: true, micOn, speaking: false, volume: 1 }],
          deafened: false,
          playbackBlocked: false,
        });
      return {
        async join(url, token, options) {
          await connect(url, token, options);
          show(options?.micEnabled ?? true);
        },
        leave,
        setMicEnabled: async (enabled) => show(enabled),
        setDeafened: vi.fn(),
        setUserVolume: vi.fn(),
        retryPlayback: vi.fn(),
      };
    },
  });
  const { unmount } = render(
    <App
      account={account}
      lobby={lobby}
      chat={fakeChat()}
      session={session}
      devices={{
        supportsOutput: true,
        list: async () => ({ inputs: [], outputs: [] }),
        watch: () => () => {},
        monitor: vi.fn(),
        playTest: vi.fn(),
      }}
      shortcuts={shortcuts}
      playSound={vi.fn()}
      settingsStore={settingsStore}
      update={update}
    />,
  );
  const lose = () => act(async () => disconnect());
  return { settingsStore, request, connect, leave, listen, lose, unmount, session };
}

function openDialog(button: string, field: string) {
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
    calls: [],
    online: [],
    error: null,
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    connect: vi.fn(),
    disconnect: vi.fn(),
    create: vi.fn(),
    remove: vi.fn(),
    voiceToken: () => "test-access",
  } satisfies Lobby;
}

it("opens the lobby and waits for a group selection", async () => {
  const lobby = friendsLobby();
  const { request, connect, leave, unmount } = setup({ lobby });
  expect(lobby.connect).toHaveBeenCalledExactlyOnceWith("Вася");
  expect(request).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Микрофон при входе в группу" }));
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByText("На связи");
  expect(request).toHaveBeenCalledWith("group-id", "Вася", expect.any(AbortSignal), "test-access");
  expect(connect).toHaveBeenCalledWith("wss://media.test", "test", { micEnabled: false });
  fireEvent.click(screen.getByRole("button", { name: "Лобби" }));
  await screen.findByText("Выберите группу для разговора");
  expect(leave).toHaveBeenCalledOnce();
  expect(lobby.disconnect).not.toHaveBeenCalled();
  unmount();
  expect(lobby.disconnect).toHaveBeenCalledOnce();
});

it("shows the call next to its chat and keeps the controls in one place", async () => {
  const { leave } = setup();
  const own = within(screen.getByRole("region", { name: "Вы" }));
  expect(own.getByText("В лобби")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByText("На связи");
  expect(own.getByText("Микрофон включён")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Чат" }));
  expect(screen.getByLabelText("Сообщение")).toBeTruthy();
  expect(screen.getByRole("list", { name: "Участники" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Чат" })).toBeNull();
  expect(leave).not.toHaveBeenCalled();
  fireEvent.click(own.getByRole("button", { name: "Выйти" }));
  await waitFor(() => expect(leave).toHaveBeenCalledOnce());
  // The chat stays open without the call.
  expect(screen.getByLabelText("Сообщение")).toBeTruthy();
});

it("opens a group with its chat until the user closes one", async () => {
  const { settingsStore } = setup({ chatOpen: true });
  expect(screen.queryByLabelText("Сообщение")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByText("На связи");
  expect(screen.getByLabelText("Сообщение")).toBeTruthy();

  // Going to the lobby is not a decision about the chat.
  fireEvent.click(screen.getByRole("button", { name: "Лобби" }));
  await screen.findByText("Выберите группу для разговора");
  expect(screen.queryByLabelText("Сообщение")).toBeNull();
  expect(settingsStore.saveChatOpen).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByText("На связи");
  fireEvent.click(screen.getByRole("button", { name: "Закрыть чат" }));
  expect(settingsStore.saveChatOpen).toHaveBeenCalledExactlyOnceWith(false);

  fireEvent.click(screen.getByRole("button", { name: "Лобби" }));
  await screen.findByText("Выберите группу для разговора");
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByText("На связи");
  expect(screen.queryByLabelText("Сообщение")).toBeNull();
});

it("shows that the call is coming back and lets the user switch the microphone meanwhile", async () => {
  const { request, lose } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByText("На связи");
  const mic = screen.getByRole("button", { name: "Микрофон" });
  expect(mic.getAttribute("aria-pressed")).toBe("true");
  let answer!: () => void;
  const paused = new Promise<void>((resolve) => (answer = resolve));
  request.mockImplementationOnce(async (room, name) => {
    await paused;
    return { room, name, url: "wss://media.test", token: "test" };
  });

  await lose();
  expect(screen.getByText("Переподключение…")).toBeTruthy();
  // The reason is in the diagnostics. Here it would only repeat the status.
  expect(screen.queryByRole("alert")).toBeNull();
  expect(mic.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(mic);
  expect(mic.getAttribute("aria-pressed")).toBe("false");
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  await act(async () => answer());
  await screen.findByText("На связи");
  expect(mic.getAttribute("aria-pressed")).toBe("false");
});

it.each([
  ["open", "F9"],
  ["ptt", "F8"],
] as const)("listens in the mode %s only to its own key %s, and only in a call", async (mode, key) => {
  const { listen } = setup({ audio: { ...defaultAudio, mode, talkKey: "F8", muteKey: "F9" } });
  expect(listen).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByText("На связи");
  expect(new Set(listen.mock.calls.map(([chosen]) => chosen))).toEqual(new Set([key]));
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
  const { unmount } = setup({ lobby, account });
  expect(account.open).toHaveBeenCalledOnce();
  expect(lobby.connect).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Ваше имя")).toBeTruthy();

  update({ phase: "signed-in" });
  expect(lobby.connect).toHaveBeenCalledExactlyOnceWith("Вася");
  const nickname = openDialog("Настройки", "Никнейм");
  expect(nickname.value).toBe("Вася");
  fireEvent.change(nickname, { target: { value: "   " } });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
  expect((await screen.findByRole("alert")).textContent).toContain("никнейм");
  expect(account.rename).not.toHaveBeenCalled();
  account.rename.mockResolvedValueOnce("name_taken");
  fireEvent.change(nickname, { target: { value: "Петя" } });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("уже занято"));
  expect(account.rename).toHaveBeenCalledExactlyOnceWith("Петя");

  update({ phase: "signed-out", error: "signed_out" });
  expect(lobby.disconnect).toHaveBeenCalledOnce();
  expect(screen.getByRole("heading", { name: "Добро пожаловать" })).toBeTruthy();
  unmount();
  expect(account.close).toHaveBeenCalledOnce();
});

it("ends the call when this computer is signed out", async () => {
  const { account, update } = friendsAccount("signed-in");
  const { leave, session } = setup({ account });
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByText("На связи");
  await act(async () => update({ phase: "signed-out", error: "signed_out" }));
  expect(leave).toHaveBeenCalledOnce();
  expect(session.getSnapshot().phase).toBe("disconnected");
});

it("does not keep an error of the call after this computer is signed out", async () => {
  const { account, update } = friendsAccount("signed-in");
  const { request } = setup({ account });
  request.mockRejectedValueOnce(new VoiceError("accessDenied"));
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByRole("alert");
  await act(async () => update({ phase: "signed-out" }));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("explains why a call did not start and lets the user try again", async () => {
  const { request } = setup();
  request.mockRejectedValueOnce(new VoiceError("accessDenied"));
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Нет доступа к этой комнате.");
  fireEvent.click(screen.getByRole("button", { name: "Друзья" }));
  await screen.findByText("На связи");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("saves the appearance and the sound, but keeps an unchanged name", async () => {
  const { account } = friendsAccount("signed-in");
  const { settingsStore } = setup({ account });
  openDialog("Настройки", "Никнейм");
  fireEvent.click(screen.getByRole("button", { name: "Мята" }));
  fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
  await waitFor(() => expect(settingsStore.saveAccent).toHaveBeenCalledExactlyOnceWith("mint"));
  expect(settingsStore.saveAudio).toHaveBeenCalledExactlyOnceWith(defaultAudio);
  expect(account.rename).not.toHaveBeenCalled();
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
  setup({ lobby, update });
  expect(update.open).toHaveBeenCalledOnce();
  expect(screen.getByRole("status").textContent).toContain("Проверяем обновления");
  expect(lobby.connect).not.toHaveBeenCalled();

  act(() => {
    state = { ...state, starting: false };
    changed();
  });
  expect(lobby.connect).toHaveBeenCalledOnce();
});
