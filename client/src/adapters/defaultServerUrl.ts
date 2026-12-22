import { isTauri } from "@tauri-apps/api/core";
import { normalizeServerUrl } from "../shared/serverUrl";

// Local launchers set their own host. Packaged clients always use the trusted build origin.
export function pinnedDesktopServer() {
  const mode = import.meta.env.VITE_DADIS_VOICE_BACKEND?.trim();
  return (
    isTauri() &&
    !import.meta.env.DEV &&
    !import.meta.env.VITE_DADIS_LOCAL_HOST &&
    !import.meta.env.VITE_DADIS_LOCAL_PORT &&
    (!mode || mode === "auto")
  );
}

export function defaultServerUrl(desktopWorker?: string): string {
  if (pinnedDesktopServer()) return normalizeServerUrl(desktopWorker ?? "");
  const configured = import.meta.env.VITE_DADIS_SERVER_URL?.trim();
  if (configured) return normalizeServerUrl(configured);
  if (isTauri() || import.meta.env.DEV) {
    const host = import.meta.env.VITE_DADIS_LOCAL_HOST || "127.0.0.1";
    const port = import.meta.env.VITE_DADIS_LOCAL_PORT || "3000";
    return normalizeServerUrl(`http://${host}:${port}`);
  }
  return window.location.origin;
}
