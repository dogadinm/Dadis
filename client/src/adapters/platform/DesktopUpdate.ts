import { Channel, invoke } from "@tauri-apps/api/core";
import type { AppUpdate, UpdateSnapshot } from "../../features/update/AppUpdate";

const hour = 60 * 60_000;
// The computer may be offline at the start, or the account may still be loading.
const retryDelay = 60_000;
// Without an answer Dadis opens as usual. A new version is then only offered.
const startLimit = 3_000;

interface NewVersion {
  version: string;
  tried: boolean;
}

// Windows does the work: client/src-tauri/src/updates.rs checks the signature and runs the installer.
export class DesktopUpdate implements AppUpdate {
  private readonly listeners = new Set<() => void>();
  private state: UpdateSnapshot = { starting: true, version: null, progress: null, failed: false };
  private timer?: ReturnType<typeof setTimeout>;
  private startTimer?: ReturnType<typeof setTimeout>;
  private opened = 0;

  // The server gives updates only to friends. The credential may change while Dadis is running.
  constructor(private readonly credential: () => Promise<string | undefined>) {}

  getSnapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  open() {
    this.startTimer = setTimeout(() => {
      if (this.state.progress === null) this.update({ starting: false });
    }, startLimit);
    void this.check(++this.opened);
  }

  close() {
    this.opened++;
    clearTimeout(this.timer);
    clearTimeout(this.startTimer);
  }

  install = () => {
    if (!this.state.version || this.state.progress !== null) return;
    this.update({ progress: 0, failed: false });
    const progress = new Channel<number>((percent) => {
      if (this.state.progress !== null) this.update({ progress: percent });
    });
    // After a success the installer closes Dadis, so there is no answer.
    invoke("install_update", { progress }).catch(() =>
      this.update({ starting: false, progress: null, failed: true }),
    );
  };

  private async check(run: number) {
    let delay = hour;
    // A check during an installation would replace the version that is being installed.
    if (this.state.progress === null) {
      try {
        const credential = (await this.credential()) ?? "";
        const found = await invoke<NewVersion | null>("check_update", { credential });
        if (run !== this.opened) return;
        const { starting } = this.state;
        this.update({ version: found?.version ?? null });
        if (starting && found && !found.tried) this.install();
        else this.update({ starting: false });
      } catch {
        if (run !== this.opened) return;
        this.update({ starting: false });
        // Not worth a message: the lobby already tells that the server does not answer.
        delay = retryDelay;
      }
    }
    this.timer = setTimeout(() => void this.check(run), delay);
  }

  private update(change: Partial<UpdateSnapshot>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
}
