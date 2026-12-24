import type { Lobby, LobbyError, LobbySnapshot } from "../../features/lobby/Lobby";
import { LOBBY_PROTOCOL, type LobbyCommand } from "../../shared/protocol.generated";
import { ReconnectPolicy } from "../../shared/ReconnectPolicy";
import { normalizeServerUrl, socketUrl } from "../../shared/serverUrl";
import { lobbyToken } from "./accessCodes";
import { isValidName, parseEvent } from "./lobbyProtocol";

const initialTimeout = 15_000;
const heartbeat = 25_000;
const offline: LobbySnapshot = { phase: "offline", groups: [], error: null };

export class DadisLobby implements Lobby {
  private readonly origin: string;
  private readonly listeners = new Set<() => void>();
  private readonly reconnect = new ReconnectPolicy();
  private state = offline;
  private socket?: WebSocket;
  private timer?: ReturnType<typeof setTimeout>;
  #access?: { url: string; token: string };

  constructor(
    server: string,
    // Credentials that this computer already has. They replace the code that a user would enter.
    private readonly knownToken?: () => string | undefined,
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

  clearError = () => {
    if (this.state.error) this.update({ ...this.state, error: null });
  };

  connect = (name: string, code: string) => {
    if (this.state.phase !== "offline") return;
    const user = name.trim();
    if (!isValidName(user)) return this.stop("invalid_name");
    const token = this.knownToken ? this.knownToken() : lobbyToken(code.trim());
    if (!token) return this.stop("invalid_code");

    this.#access = { url: socketUrl(this.origin, "/v1/lobby", { name: user }), token };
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
      if (!event) return this.stop("invalid_message");
      if (event.type === "error") {
        if (this.state.phase !== "online") return this.stop(event.code);
        return this.update({ ...this.state, error: event.code });
      }
      // Only a valid group list confirms admission, including on reconnect.
      if (this.state.phase !== "online") this.reconnect.connected();
      this.schedulePing();
      this.update({ phase: "online", groups: event.groups, error: null });
    };
  }

  private schedulePing() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = setTimeout(() => this.lost("timeout"), heartbeat);
      this.send("ping");
    }, heartbeat);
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
    // Do not retry rejected initial credentials or replay outstanding commands.
    const delay = this.state.phase === "connecting" ? undefined : this.reconnect.nextDelay();
    if (delay === undefined) return this.stop(error);
    this.closeSocket();
    this.timer = setTimeout(() => this.open(), delay);
    this.update({ ...this.state, phase: "reconnecting", error: null });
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
