import type { Chat, ChatError, ChatItem, ChatSnapshot } from "../../features/chat/Chat";
import type { Lobby } from "../../features/lobby/Lobby";
import type {
  ChatErrorCode,
  ChatMessage,
  MessagePage,
  NewMessage,
} from "../../shared/protocol.generated";
import { normalizeServerUrl } from "../../shared/serverUrl";
import { isValidText, trimName } from "../../shared/validation";
import { isMessage, type ChatNews } from "./lobbyProtocol";
import { answerCode, callServer } from "./request";

const closed: ChatSnapshot = {
  group: undefined,
  phase: "loading",
  items: [],
  more: false,
  loadingOlder: false,
  error: null,
};

// The compiler requires this list to match the server's codes exactly.
const errorCodes: Record<ChatErrorCode, true> = {
  invalid_message: true,
  missing: true,
  not_yours: true,
  signed_out: true,
  rate_limited: true,
  server: true,
};

class Failure extends Error {
  constructor(readonly code: ChatError) {
    super(code);
  }
}

interface Outgoing {
  readonly group: string;
  readonly message: NewMessage;
  readonly sentAt: number;
  failed: boolean;
}

interface NewsSource extends Pick<Lobby, "getSnapshot" | "subscribe"> {
  watchChat(listener: (news: ChatNews) => void): void;
}

// Reads and writes messages over HTTP. The lobby tells about changes while it is connected, so
// after every new connection the latest messages are read again.
export class DadisChat implements Chat {
  private readonly origin: string;
  private readonly listeners = new Set<() => void>();
  private state = closed;
  // What the server has confirmed for the open group, from old to new.
  private known: ChatMessage[] = [];
  // Messages of all groups that are not confirmed yet.
  private outbox: Outgoing[] = [];
  private me?: string;
  private reading = new AbortController();
  private writing = new AbortController();
  private flushing = false;
  // What happened since the current reading has started. Its answer may not know that yet.
  private readonly arrived = new Set<string>();
  private readonly removed = new Set<string>();
  private online: boolean;

  constructor(
    server: string,
    // The key of this computer from the account, while it is signed in.
    private readonly deviceToken: () => string | undefined,
    lobby: NewsSource,
  ) {
    this.origin = normalizeServerUrl(server);
    this.online = lobby.getSnapshot().phase === "online";
    lobby.watchChat((news) => this.hear(news));
    lobby.subscribe(() => {
      const { phase, error } = lobby.getSnapshot();
      const online = phase === "online";
      const returned = online && !this.online;
      this.online = online;
      if (returned && this.state.group) this.reload();
      // The person has left the lobby on purpose, for example signed out.
      if (phase === "offline" && !error) this.forget();
    });
  }

  getSnapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  open = (group: string) => {
    if (this.state.group === group) return;
    this.known = [];
    this.state = { ...closed, group };
    this.reload();
  };

  close = () => {
    if (!this.state.group) return;
    this.reading.abort();
    this.known = [];
    this.update(closed);
  };

  reload = () => {
    const { group, phase } = this.state;
    if (!group) return;
    this.reading.abort();
    this.reading = new AbortController();
    this.arrived.clear();
    this.removed.clear();
    this.update({
      phase: phase === "ready" ? "ready" : "loading",
      loadingOlder: false,
      error: null,
    });
    void this.read(group, "", (page) => this.merge(page));
  };

  loadOlder = () => {
    const { group, phase, more, loadingOlder } = this.state;
    const [first] = this.known;
    if (!group || phase !== "ready" || !more || loadingOlder || !first) return;
    this.update({ loadingOlder: true, error: null });
    void this.read(group, "?before=" + first.number, ({ messages, more }) => {
      this.known.unshift(...messages.filter(({ id }) => !this.removed.has(id)));
      this.update({ loadingOlder: false, more });
    });
  };

  send = (text: string) => {
    const { group } = this.state;
    const value = trimName(text);
    if (!group) return;
    if (!isValidText(value)) return this.update({ error: "invalid_message" });
    const message = { id: crypto.randomUUID(), text: value };
    this.outbox.push({ group, message, sentAt: Date.now(), failed: false });
    this.update({ error: null });
    void this.flush();
  };

  resend = (id: string) => {
    const outgoing = this.outbox.find(({ message }) => message.id === id);
    if (!outgoing) return;
    outgoing.failed = false;
    this.update({ error: null });
    void this.flush();
  };

  discard = (id: string) => {
    this.settle(id);
    this.update({});
  };

  remove = (id: string) => {
    const { group } = this.state;
    if (!group) return;
    this.update({ error: null });
    const { signal } = this.writing;
    this.request("DELETE", `${messagesOf(group)}/${id}`, signal).then(
      () => this.hear({ type: "removed", group, id }),
      (error) => this.fail(group, signal, error),
    );
  };

  private async read(group: string, query: string, show: (page: MessagePage) => void) {
    const { signal } = this.reading;
    try {
      const page = readPage(await this.request("GET", messagesOf(group) + query, signal));
      if (signal.aborted) return;
      this.me = page.me;
      show(page);
    } catch (error) {
      if (this.state.phase === "loading" && !signal.aborted) this.update({ phase: "failed" });
      this.fail(group, signal, error);
    }
  }

  // Show the latest page and keep the older messages if nothing is missing in between.
  private merge({ messages, more }: MessagePage) {
    const first = messages.length ? messages[0].number : Infinity;
    const last = messages.at(-1)?.number ?? 0;
    const before = this.known.filter(({ id }) => !this.arrived.has(id));
    const joined = before.some(({ number }) => number >= first);
    const older = joined ? before.filter(({ number }) => number < first) : [];
    const newer = this.known.filter(({ id, number }) => this.arrived.has(id) && number > last);
    this.known = [...older, ...messages.filter(({ id }) => !this.removed.has(id)), ...newer];
    for (const { id } of messages) this.settle(id);
    this.update({ phase: "ready", more: older.length ? this.state.more : more });
  }

  private hear(news: ChatNews) {
    if (news.type === "message") {
      this.settle(news.message.id);
      if (news.group === this.state.group) this.add(news.message);
    } else if (news.group === this.state.group) {
      this.removed.add(news.id);
      this.known = this.known.filter(({ id }) => id !== news.id);
    }
    this.update({});
  }

  private add(message: ChatMessage) {
    if (this.removed.has(message.id) || this.known.some(({ id }) => id === message.id)) return;
    this.arrived.add(message.id);
    this.known.push(message);
    this.known.sort((a, b) => a.number - b.number);
  }

  // One message at a time, so they arrive in the order in which they were written.
  private async flush() {
    if (this.flushing) return;
    this.flushing = true;
    let next: Outgoing | undefined;
    while ((next = this.outbox.find(({ failed }) => !failed))) {
      const { group, message } = next;
      const { signal } = this.writing;
      try {
        const answer = await this.request("POST", messagesOf(group), signal, message);
        if (!isMessage(answer)) throw new Failure("server");
        if (!signal.aborted) this.hear({ type: "message", group, message: answer });
      } catch (error) {
        next.failed = true;
        this.fail(group, signal, error);
      }
    }
    this.flushing = false;
  }

  private settle(id: string) {
    this.outbox = this.outbox.filter(({ message }) => message.id !== id);
  }

  private forget() {
    this.writing.abort();
    this.writing = new AbortController();
    this.outbox = [];
    this.me = undefined;
    this.close();
  }

  private fail(group: string, signal: AbortSignal, error: unknown) {
    if (signal.aborted || group !== this.state.group) return;
    const code = error instanceof Failure ? error.code : "server";
    this.update({ loadingOlder: false, error: code });
  }

  private async request(method: string, path: string, signal: AbortSignal, body?: NewMessage) {
    const token = this.deviceToken();
    if (!token) throw new Failure("signed_out");
    const answer = await callServer(this.origin, { method, path, token, body, signal }).catch(() => {
      throw new Failure("network");
    });
    if (answer.status === 200 || answer.status === 204) return answer.body;
    const code = answerCode(answer, errorCodes);
    // A server without the chat does not know the path at all.
    throw new Failure(code ?? (answer.status === 404 ? "unsupported" : "server"));
  }

  private update(changes: Partial<ChatSnapshot>) {
    const state = { ...this.state, ...changes };
    this.state = { ...state, items: this.items(state.group) };
    for (const listener of this.listeners) listener();
  }

  private items(group?: string): ChatItem[] {
    const sent = this.known.map(({ id, author, text, sent_at }) => ({
      id,
      author,
      text,
      sentAt: sent_at,
      own: author.id === this.me,
      state: "sent" as const,
    }));
    const outgoing = this.outbox
      .filter((message) => message.group === group)
      .map(({ message: { id, text }, sentAt, failed }) => ({
        id,
        author: { id: this.me ?? "", name: "" },
        text,
        sentAt,
        own: true,
        state: failed ? ("failed" as const) : ("sending" as const),
      }));
    return [...sent, ...outgoing];
  }
}

function messagesOf(group: string) {
  return `/v1/groups/${group}/messages`;
}

function readPage(value: Partial<MessagePage> | undefined): MessagePage {
  const { me, messages, more } = value ?? {};
  if (typeof me !== "string" || typeof more !== "boolean" || !Array.isArray(messages))
    throw new Failure("server");
  if (!messages.every(isMessage)) throw new Failure("server");
  return { me, messages, more };
}
