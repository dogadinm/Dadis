import type { Group, Lobby, LobbyError, LobbySnapshot } from "../features/lobby/Lobby";
import {
  LOBBY_PROTOCOL,
  type LobbyCommand,
  type LobbyErrorCode,
  type LobbyEvent,
} from "../shared/protocol.generated";
import { normalizeServerUrl } from "../shared/serverUrl";
import { NAME_LIMIT } from "../shared/validation";

const initialTimeout = 15_000;
const heartbeat = 25_000;
const retryDelays = [500, 1500, 4000];
// The compiler requires this list to match the server's codes exactly.
const serverErrors: Record<LobbyErrorCode, true> = {
  invalid_name: true,
  duplicate: true,
  limit: true,
  missing: true,
  invalid_message: true,
  rate_limited: true,
  server: true,
};
const offline: LobbySnapshot = { phase: "offline", groups: [], error: null };

function validName(name: string) {
  const chars = Array.from(name);
  return chars.length > 0 && chars.length <= NAME_LIMIT && chars.every((c) => c.charCodeAt(0) >= 32);
}

function isGroup(value: unknown): value is Group {
  return (
    !!value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.id) &&
    "name" in value &&
    typeof value.name === "string" &&
    value.name === value.name.trim() &&
    validName(value.name)
  );
}

function isErrorCode(value: unknown): value is LobbyErrorCode {
  return typeof value === "string" && Object.hasOwn(serverErrors, value);
}

function parseEvent(data: unknown): LobbyEvent | undefined {
  if (typeof data !== "string") return;
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(data);
  } catch {
    return;
  }
  if (!message || typeof message !== "object") return;
  const { type, groups, code } = message;
  if (type === "groups" && Array.isArray(groups) && groups.length <= 32 && groups.every(isGroup)) {
    if (new Set(groups.map((group) => group.id)).size !== groups.length) return;
    return { type, groups: groups.map(({ id, name }) => ({ id, name })) };
  }
  if (type === "error" && isErrorCode(code)) return { type, code };
}

export class DadisLobby implements Lobby {
  private readonly origin: string;
  private readonly listeners = new Set<() => void>();
  private state = offline;
  private socket?: WebSocket;
  private timer?: ReturnType<typeof setTimeout>;
  private retries = 0;
  private onlineSince = 0;
  #access?: { url: string; token: string };

  constructor(
    server: string,
    private readonly desktopKey?: string,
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
    const key = this.desktopKey ?? code.trim();
    if (!validName(user)) return this.stop("invalid_name");
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) return this.stop("invalid_code");

    const url = new URL("/v1/lobby", this.origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("name", user);
    this.#access = { url: url.href, token: "l1." + key };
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
    if (!validName(value)) return this.update({ ...this.state, error: "invalid_name" });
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
      if (this.state.phase !== "online") this.onlineSince = Date.now();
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
    if (this.state.phase === "online" && Date.now() - this.onlineSince > 30_000) this.retries = 0;
    // Do not retry rejected initial credentials or replay outstanding commands.
    if (this.state.phase === "connecting" || this.retries === retryDelays.length) {
      return this.stop(error);
    }
    this.closeSocket();
    this.timer = setTimeout(() => this.open(), retryDelays[this.retries++]);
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
    this.retries = 0;
    this.closeSocket();
    this.update({ ...offline, error });
  }

  private update(state: LobbySnapshot) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
