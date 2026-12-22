export type ServerUrlErrorKind = "invalidAddress" | "unsupportedProtocol" | "notOrigin";

export class ServerUrlError extends Error {
  readonly kind: ServerUrlErrorKind;

  constructor(kind: ServerUrlErrorKind) {
    super(kind);
    this.name = "ServerUrlError";
    this.kind = kind;
  }
}

export function isLocalHost(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost";
}

export function normalizeServerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new ServerUrlError("invalidAddress");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHost(url.hostname))) {
    throw new ServerUrlError("unsupportedProtocol");
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new ServerUrlError("notOrigin");
  }
  return url.origin;
}

// Secrets never belong in the query. They are sent as a WebSocket subprotocol instead.
export function socketUrl(server: string, path: string, query: Record<string, string>): string {
  const url = new URL(path, server);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = new URLSearchParams(query).toString();
  return url.href;
}
