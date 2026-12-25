// @vitest-environment jsdom
import { useState, useSyncExternalStore } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VoiceSession, type RoomAccessProvider, type VoiceEngine } from "../../voice";
import { useVoiceSession } from "../voice/useVoiceSession";
import { fakeChat } from "../chat/fakeChat";
import type { Lobby, LobbySnapshot } from "./Lobby";
import { LobbyView } from "./LobbyView";

// The background draws on a canvas, which JSDOM does not implement.
vi.mock("../../shared/art/Landscape", () => ({ Landscape: () => null }));

afterEach(cleanup);

const games = { id: "games", name: "Игры" };
const music = { id: "music", name: "Музыка" };

function fakeLobby(initial: Partial<LobbySnapshot>) {
  let state: LobbySnapshot = {
    phase: "online",
    groups: [games, music],
    calls: [],
    online: [],
    error: null,
    ...initial,
  };
  const listeners = new Set<() => void>();
  const lobby = {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect: vi.fn(),
    disconnect: vi.fn(),
    create: vi.fn(),
    remove: vi.fn(),
    voiceToken: vi.fn<Lobby["voiceToken"]>((id) => "token-" + id),
  } satisfies Lobby;
  function update(next: Partial<LobbySnapshot>) {
    state = { ...state, ...next };
    act(() => listeners.forEach((listener) => listener()));
  }
  return { lobby, update };
}

function setup(initial: Partial<LobbySnapshot> = {}) {
  const chat = fakeChat();
  const { lobby, update } = fakeLobby(initial);
  const request = vi.fn<RoomAccessProvider["request"]>(async (room, name) => ({
    room,
    name,
    url: "wss://media.test",
    token: "test",
  }));
  const join = vi.fn<VoiceEngine["join"]>(async () => {});
  const leave = vi.fn<VoiceEngine["leave"]>(async () => {});
  let disconnect = () => {};
  const session = new VoiceSession({
    access: { request },
    createEngine: ({ onChange, onDisconnected }) => {
      disconnect = onDisconnected;
      const show = (micOn: boolean) =>
        onChange({
          phase: "connected",
          members: [{ id: "me", name: "Alex", isLocal: true, micOn, speaking: false, volume: 1 }],
          deafened: false,
          playbackBlocked: false,
        });
      return {
        async join(url, token, options) {
          await join(url, token, options);
          show(options?.micEnabled ?? true);
        },
        leave,
        setMicEnabled: async (enabled) => show(enabled),
        setDeafened() {},
        setUserVolume() {},
        async retryPlayback() {},
      };
    },
  });

  // Owns the same state as App.
  function Owner() {
    const state = useSyncExternalStore(lobby.subscribe, lobby.getSnapshot);
    const voice = useVoiceSession(session);
    const [startMic, setStartMic] = useState(true);
    const [chatOpen, setChatOpen] = useState(false);
    const name = "Alex";
    return (
      <LobbyView
        lobby={lobby}
        state={state}
        chat={chat}
        session={session}
        voice={voice}
        name={name}
        startMic={startMic}
        onStartMic={setStartMic}
        onJoin={async (id, micEnabled, accessCode) => {
          await session.join(id, name, { micEnabled, accessCode });
        }}
        chatOpen={chatOpen}
        onChatOpen={setChatOpen}
        call={
          voice.call
            ? {
                call: { ...voice.call, room: `Звонок: ${voice.call.room}` },
                busy: voice.busy,
                reconnecting: false,
                onMic() {},
                onAudio() {},
                onVolumeChange() {},
                onRetryPlayback() {},
                onLeave: () => void session.leave(),
              }
            : undefined
        }
        settings={null}
      />
    );
  }

  const { unmount } = render(<Owner />);
  const lose = () => act(async () => disconnect());
  return { lobby, chat, update, request, join, leave, lose, session, unmount };
}

const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => act(async () => void fireEvent.click(button(name)));
const enterGames = async () => {
  await press("Игры");
  expect(screen.getByText("Звонок: games")).toBeTruthy();
};

function pause() {
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => (resume = resolve));
  return { paused, resume: () => act(async () => resume()) };
}

it("carries the microphone choice into the next group and back to the lobby", async () => {
  const { session, request, join, leave } = setup();
  await enterGames();
  expect(join).toHaveBeenLastCalledWith("wss://media.test", "test", { micEnabled: true });
  await act(() => session.setMicEnabled(false));

  await press("Музыка");
  expect(screen.getByText("Звонок: music")).toBeTruthy();
  expect(leave).toHaveBeenCalledOnce();
  expect(request).toHaveBeenLastCalledWith("music", "Alex", expect.any(AbortSignal), "token-music");
  expect(join).toHaveBeenLastCalledWith("wss://media.test", "test", { micEnabled: false });

  await press("Лобби");
  expect(screen.getByRole("heading", { name: "Лобби" })).toBeTruthy();
  expect(button("Микрофон при входе в группу").getAttribute("aria-pressed")).toBe("false");
});

it("keeps the microphone choice when the call ends by itself", async () => {
  const { session, join, lose } = setup();
  await enterGames();
  await act(() => session.setMicEnabled(false));
  await lose();
  expect(screen.getByRole("heading", { name: "Лобби" })).toBeTruthy();
  await enterGames();
  expect(join).toHaveBeenLastCalledWith("wss://media.test", "test", { micEnabled: false });
});

it("returns to the lobby when the chosen group disappears before the call starts", async () => {
  const { update, request, join, session } = setup();
  const { paused, resume } = pause();
  request.mockImplementationOnce(async (room, name) => {
    await paused;
    return { room, name, url: "wss://media.test", token: "test" };
  });
  await press("Игры");
  expect(screen.getByRole("heading", { name: "Игры" })).toBeTruthy();

  update({ groups: [music] });
  expect(request.mock.calls[0][2].aborted).toBe(true);
  await resume();
  expect(join).not.toHaveBeenCalled();
  expect(session.getSnapshot().phase).toBe("disconnected");
  expect(screen.getByRole("heading", { name: "Лобби" })).toBeTruthy();
});

it("cancels the entrance while the server prepares access", async () => {
  const { request, join, session } = setup();
  const { paused, resume } = pause();
  request.mockImplementationOnce(async (room, name) => {
    await paused;
    return { room, name, url: "wss://media.test", token: "test" };
  });
  await press("Игры");
  await press("Отмена");
  await resume();
  expect(join).not.toHaveBeenCalled();
  expect(session.getSnapshot()).toMatchObject({ phase: "disconnected", error: null });

  await enterGames();
});

it("does not join a group that changed while the previous call was ending", async () => {
  const { lobby, leave, request, session } = setup();
  await enterGames();
  const { paused, resume } = pause();
  leave.mockReturnValueOnce(paused);
  await press("Музыка");
  lobby.voiceToken.mockReturnValue(undefined);
  await resume();
  expect(request).toHaveBeenCalledOnce();
  expect(session.getSnapshot().phase).toBe("disconnected");
});

it("keeps the call while the lobby reconnects and ends it when the lobby is closed", async () => {
  const { update, leave, session } = setup();
  await enterGames();
  update({ phase: "reconnecting" });
  expect(screen.getByText("Восстанавливаем соединение с лобби…")).toBeTruthy();
  expect(session.getSnapshot().phase).toBe("connected");

  await act(async () =>
    update({ phase: "offline", groups: [], calls: [], online: [], error: "invalid_message" }),
  );
  expect(leave).toHaveBeenCalledOnce();
  expect(screen.getByText("Лобби недоступно")).toBeTruthy();
});

it("starts no call when unmounted while leaving the previous one", async () => {
  const { lobby, leave, request, session, unmount } = setup();
  await enterGames();
  const { paused, resume } = pause();
  leave.mockReturnValueOnce(paused);
  await press("Музыка");
  unmount();
  expect(lobby.disconnect).toHaveBeenCalledOnce();
  await resume();
  expect(request).toHaveBeenCalledOnce();
  expect(session.getSnapshot().phase).toBe("disconnected");
});

it("opens the chat of any group without touching the call and follows the user into a group", async () => {
  const { chat, session, request } = setup();
  await press("Чат группы «Музыка»");
  expect(chat.open).toHaveBeenLastCalledWith("music");
  expect(screen.getByRole("heading", { name: "Музыка чат" })).toBeTruthy();
  expect(request).not.toHaveBeenCalled();

  await enterGames();
  expect(screen.getByRole("heading", { name: "Игры чат" })).toBeTruthy();
  await press("Чат группы «Музыка»");
  expect(screen.getByText("Звонок: games")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Музыка чат" })).toBeTruthy();
  await press("Игры");
  expect(screen.getByRole("heading", { name: "Игры чат" })).toBeTruthy();
  await press("Закрыть чат");
  expect(screen.queryByLabelText("Сообщение")).toBeNull();
  await press("Чат");
  expect(chat.open).toHaveBeenLastCalledWith("games");
  expect(session.getSnapshot().phase).toBe("connected");
  expect(request).toHaveBeenCalledOnce();
});

it("asks to delete a group only from its menu", async () => {
  const { lobby } = setup();
  expect(screen.queryByRole("button", { name: "Удалить группу" })).toBeNull();
  const menu = button("Действия с группой «Музыка»");
  await press("Действия с группой «Музыка»");
  expect(menu.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(menu, { key: "Escape" });
  expect(menu.getAttribute("aria-expanded")).toBe("false");

  // JSDOM does not implement native modal dialogs.
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = () => dialog.setAttribute("open", "");
  dialog.close = () => dialog.removeAttribute("open");
  await press("Действия с группой «Музыка»");
  await press("Удалить группу");
  expect(menu.getAttribute("aria-expanded")).toBe("false");
  expect(lobby.remove).not.toHaveBeenCalled();
  await press("Удалить");
  expect(lobby.remove).toHaveBeenCalledExactlyOnceWith("music");
});

it("closes the chat of a deleted group but keeps it while the lobby reconnects", async () => {
  const { chat, update } = setup();
  await press("Чат группы «Музыка»");
  update({ phase: "reconnecting" });
  expect(screen.getByRole("heading", { name: "Музыка чат" })).toBeTruthy();
  update({ phase: "online", groups: [games] });
  expect(chat.close).toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "Лобби" })).toBeTruthy();
});

it("shows who is in a group before joining", async () => {
  const people = [
    { id: "bob", name: "Боб" },
    { id: "eve", name: "Ева" },
  ];
  const { update, join } = setup({ calls: [{ group: "games", people }] });
  const list = screen.getByRole("list", { name: "В звонке «Игры»" });
  expect([...list.children].map((person) => person.textContent)).toEqual(["Боб", "Ева"]);
  expect(screen.queryByRole("list", { name: "В звонке «Музыка»" })).toBeNull();
  expect(join).not.toHaveBeenCalled();

  update({ calls: [] });
  expect(screen.queryByRole("list", { name: "В звонке «Игры»" })).toBeNull();
});

it("shows who is in the lobby and moves people into the group they join", () => {
  const [bob, eve] = [
    { id: "bob", name: "Боб" },
    { id: "eve", name: "Ева" },
  ];
  const { update } = setup({ online: [bob, eve] });
  const names = (label: string) =>
    [...(screen.queryByRole("list", { name: label })?.children ?? [])].map((row) => row.textContent);
  expect(names("В лобби")).toEqual(["Боб", "Ева"]);
  expect(names("Люди в лобби")).toEqual(["Боб", "Ева"]);

  update({ calls: [{ group: "games", people: [bob] }] });
  expect(names("В лобби")).toEqual(["Ева"]);
  expect(names("В звонке «Игры»")).toEqual(["Боб"]);

  // Someone in a call whose lobby connection is lost is still shown once.
  update({ online: [eve], calls: [{ group: "games", people: [bob, eve] }] });
  expect(screen.queryByRole("list", { name: "В лобби" })).toBeNull();
});
