import { isTauri } from "@tauri-apps/api/core";
import { normalizeServerUrl } from "../shared/serverUrl";

export function defaultServerUrl(): string {
  if (isTauri() || import.meta.env.DEV) {
    const host = import.meta.env.VITE_DADIS_LOCAL_HOST || "127.0.0.1";
    const port = import.meta.env.VITE_DADIS_LOCAL_PORT || "3000";
    return normalizeServerUrl(`http://${host}:${port}`);
  }
  return window.location.origin;
}
