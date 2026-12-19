import { isTauri } from "@tauri-apps/api/core";

const localHosts = new Set(["127.0.0.1", "localhost"]);

export function defaultServerUrl(): string {
  if (isTauri() || import.meta.env.DEV) {
    const port = import.meta.env.VITE_DADIS_LOCAL_PORT || "3000";
    return normalizeServerUrl(`http://127.0.0.1:${port}`);
  }
  return window.location.origin;
}

export function normalizeServerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Укажите полный адрес сервера, например https://voice.example.org");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHosts.has(url.hostname))) {
    throw new Error("Для удалённого сервера нужен адрес с https://");
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Укажите только адрес сервера и порт без пути и параметров.");
  }
  return url.origin;
}

export async function requestRoomToken(room: string, name: string, serverUrl: string) {
  const endpoint = new URL("/api/token", normalizeServerUrl(serverUrl));
  endpoint.search = new URLSearchParams({ name, room }).toString();
  const response = await fetch(endpoint, {
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("Token request failed");
  const data = await response.json();
  if (typeof data?.token !== "string" || !data.token || typeof data?.url !== "string") {
    throw new Error("Invalid room credentials");
  }
  const media = new URL(data.url);
  const local = localHosts.has(endpoint.hostname) && localHosts.has(media.hostname);
  if (!(media.protocol === "wss:" || (local && media.protocol === "ws:")) ||
      media.username || media.password || media.search || media.hash) {
    throw new Error("Invalid media server URL");
  }
  return { token: data.token as string, url: data.url as string };
}
