export function isLocalHost(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost";
}

// The address of a server without anything else. Only a server on this computer may work without HTTPS.
export function normalizeServerUrl(value: string): string {
  const url = new URL(value.trim());
  const allowed = url.protocol === "https:" || (url.protocol === "http:" && isLocalHost(url.hostname));
  const extra = url.username || url.password || url.pathname !== "/" || url.search || url.hash;
  if (!allowed || extra) throw new Error("Invalid server address");
  return url.origin;
}

// Secrets never belong in the query. They are sent as a WebSocket subprotocol instead.
export function socketUrl(server: string, path: string, query: Record<string, string>): string {
  const url = new URL(path, server);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = new URLSearchParams(query).toString();
  return url.href;
}
