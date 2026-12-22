// @vitest-environment jsdom
import { useState, useSyncExternalStore } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VoiceSession, type RoomAccessProvider, type VoiceEngine } from "../../voice";
import { useVoiceSession } from "../voice/useVoiceSession";
import type { Lobby, LobbySnapshot } from "./Lobby";
import { LobbyView } from "./LobbyView";

// The background draws on a canvas, which JSDOM does not implement.
vi.mock("../../shared/art/Landscape", () => ({ Landscape: () => null }));

afterEach(cleanup);

const games = { id: "games", name: "Игры" };
const music = { id: "music", name: "Музыка" };

function fakeLobby(initial: Partial<LobbySnapshot>) {
  let state: LobbySnapshot = { phase: "online", groups: [games, music], error: null, ...initial };
  const listeners = new Set<() => void>();
  const lobby = {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect: vi.fn(),
    disconnect: vi.fn(),
    clearError: vi.fn(),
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

function setup(initial: Partial<LobbySnapshot> = {}, pinnedServer = true) {
  const { lobby, update } = fakeLobby(initial);
  const request = vi.fn<RoomAccessProvider["request"]>(async (room, name) => ({
    room,
    name,
    url: "wss://media.test",
    token: "test",
  }));
  const join = vi.fn<VoiceEngine["join"]>(async () => {});
  const leave = vi.fn<VoiceEngine["leave"]>(async () => {});
  const session = new VoiceSession({
    access: { request },
    createEngine: ({ onChange }) => {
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

  // Owns the same state as App and shows the current call in one line.
  function Owner() {
    const state = useSyncExternalStore(lobby.subscribe, lobby.getSnapshot);
    const voice = useVoiceSession(session);
    const [startMic, setStartMic] = useState(true);
    const [name, setName] = useState("Alex");
    return (
      <LobbyView
        lobby={lobby}
        state={state}
        session={session}
        voice={voice}
        pinnedServer={pinnedServer}
        name={name}
        onNameChange={setName}
        startMic={startMic}
        onStartMic={setStartMic}
        onJoin={async (id, micEnabled, invitation) => {
          await session.join(id, name, { micEnabled, invitation });
        }}
      >
        {voice.call && <p>Звонок: {voice.call.room}</p>}
      </LobbyView>
    );
  }

  const { unmount } = render(<Owner />);
  return { lobby, update, request, join, leave, session, unmount };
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

it("keeps the call while the lobby reconnects and ends it when the lobby is lost", async () => {
  const { update, leave, session } = setup();
  await enterGames();
  update({ phase: "reconnecting" });
  expect(screen.getByText("Восстанавливаем соединение с лобби…")).toBeTruthy();
  expect(session.getSnapshot().phase).toBe("connected");

  await act(async () => update({ phase: "offline", groups: [], error: "connection" }));
  expect(leave).toHaveBeenCalledOnce();
  expect(screen.getByText("Лобби недоступно")).toBeTruthy();
});

it("asks for a code when the server is not pinned and leaves the call on exit", async () => {
  const { lobby, update, leave, session } = setup({ phase: "offline", groups: [] }, false);
  expect(lobby.connect).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Ваше имя"), { target: { value: " Миша " } });
  fireEvent.change(screen.getByLabelText("Код лобби"), { target: { value: " code " } });
  await press("Войти в лобби");
  expect(lobby.connect).toHaveBeenCalledExactlyOnceWith("Миша", "code");

  update({ phase: "online", groups: [games] });
  await enterGames();
  await press("Выйти из лобби");
  expect(leave).toHaveBeenCalledOnce();
  expect(lobby.disconnect).toHaveBeenCalledOnce();
  expect(session.getSnapshot().phase).toBe("disconnected");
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
