import type { Lobby, LobbyError, LobbySnapshot } from "../../features/lobby/Lobby";
import { LOBBY_PROTOCOL, type LobbyCommand } from "../../shared/protocol.generated";
import { ReconnectPolicy } from "../../shared/ReconnectPolicy";
import { normalizeServerUrl, socketUrl } from "../../shared/serverUrl";
import { isValidName, parseEvent, type ChatNews } from "./lobbyProtocol";

const initialTimeout = 15_000;
const heartbeat = 25_000;
const offline: LobbySnapshot = { phase: "offline", groups: [], calls: [], online: [], error: null };

export class DadisLobby implements Lobby {
  private readonly origin: string;
  private readonly listeners = new Set<() => void>();
  private readonly chatListeners = new Set<(news: ChatNews) => void>();
  private readonly reconnect = new ReconnectPolicy();
  private state = offline;
  private socket?: WebSocket;
  private timer?: ReturnType<typeof setTimeout>;
  #access?: { url: string; token: string };

  constructor(
    server: string,
    // The key of this computer from the account, while it is signed in.
    private readonly deviceToken: () => string | undefined,
    // The browser hides why the server did not let it in. The account can find out whether this
    // computer was signed out, so it is asked after every failed attempt.
    private readonly checkAccount?: () => void,
  ) {
    this.origin = normalizeServerUrl(server);
  }

  getSnapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  // For the chat, which has no connection of its own.
  watchChat = (listener: (news: ChatNews) => void) => {
    this.chatListeners.add(listener);
  };

  connect = (name: string) => {
    if (this.state.phase !== "offline") return;
    const user = name.trim();
    if (!isValidName(user)) return this.stop("invalid_name");
    const token = this.deviceToken();
    if (!token) return this.stop("signed_out");

    // The server sends these events only to clients that ask, because older ones do not know them.
    const wishes = { chat: "1", calls: "1", online: "1" };
    const url = socketUrl(this.origin, "/v1/lobby", { name: user, ...wishes });
    this.#access = { url, token };
    this.update({ ...offline, phase: "connecting" });
    this.open();
  };

  disconnect = () => this.stop(null);

  voiceToken = (id: string) => {
    if (this.state.phase === "online" && this.state.groups.some((group) => group.id === id)) {
      return this.#access?.token;
    }
  };

  create = (name: string) => {
    if (this.state.phase !== "online") return;
    const value = name.trim();
    if (!isValidName(value)) return this.update({ ...this.state, error: "invalid_name" });
    this.command({ type: "create", name: value });
  };

  remove = (id: string) => {
    if (this.state.phase !== "online") return;
    if (!this.state.groups.some((group) => group.id === id))
      return this.update({ ...this.state, error: "missing" });
    this.command({ type: "delete", id });
  };

  private open() {
    if (!this.#access || this.socket) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.#access.url, [LOBBY_PROTOCOL, this.#access.token]);
    } catch {
      // WebSocket constructor errors may contain the secret subprotocol.
      return this.lost("connection");
    }
    this.socket = socket;
    this.timer = setTimeout(() => this.lost("timeout"), initialTimeout);
    socket.onerror = socket.onclose = () => {
      if (this.socket === socket) this.lost("connection");
    };
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      if (data === "pong") {
        if (this.state.phase === "online") this.schedulePing();
        return;
      }
      const event = parseEvent(data);
      if (event === null) return;
      if (!event) return this.stop("invalid_message");
      if (event.type === "error") {
        if (this.state.phase === "connecting") return this.stop(event.code);
        if (this.state.phase === "reconnecting") return this.lost("connection");
        return this.update({ ...this.state, error: event.code });
      }
      if (event.type === "calls") return this.update({ ...this.state, calls: event.calls });
      if (event.type === "online") return this.update({ ...this.state, online: event.people });
      if (event.type !== "groups") {
        for (const listener of this.chatListeners) listener(event);
        return;
      }
      // Only a valid group list confirms admission, including on reconnect.
      if (this.state.phase !== "online") {
        this.reconnect.connected();
        // Later lists must not delay the ping: the server closes a connection that says nothing.
        this.schedulePing();
      }
      this.update({ ...this.state, phase: "online", groups: event.groups, error: null });
    };
  }

  private schedulePing() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = setTimeout(() => this.lost("timeout"), heartbeat);
      this.send("ping");
    }, heartbeat);
  }

  private clearError() {
    if (this.state.error) this.update({ ...this.state, error: null });
  }

  private command(command: LobbyCommand) {
    this.send(JSON.stringify(command));
  }

  private send(message: string) {
    if (this.socket?.readyState !== WebSocket.OPEN) return this.lost("connection");
    try {
      this.socket.send(message);
    } catch {
      return this.lost("connection");
    }
    if (message !== "ping") this.clearError();
  }

  private lost(error: "timeout" | "connection") {
    const { phase } = this.state;
    if (phase !== "online") this.checkAccount?.();
    // The user sees at once that the first attempt has failed. A lobby that was open comes back
    // by itself, without the commands that were lost with the connection.
    if (phase === "connecting") return this.stop(error);
    this.closeSocket();
    this.timer = setTimeout(() => this.open(), this.reconnect.nextDelay());
    this.update({ ...this.state, phase: "reconnecting", calls: [], online: [], error: null });
  }

  private closeSocket() {
    clearTimeout(this.timer);
    const socket = this.socket;
    if (!socket) return;
    this.socket = undefined;
    socket.onclose = socket.onmessage = socket.onerror = null;
    socket.close();
  }

  private stop(error: LobbyError | null) {
    if (this.state.phase === "offline" && this.state.error === error) return;
    this.#access = undefined;
    this.reconnect.reset();
    this.closeSocket();
    this.update({ ...offline, error });
  }

  private update(state: LobbySnapshot) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
