import { invoke, isTauri } from "@tauri-apps/api/core";

// What this computer remembers about an account on one server.
export interface SavedAccount {
  readonly name: string;
  // The user can read it in the settings.
  readonly key: string;
  // Signs this computer in.
  readonly device: string;
}

export interface AccountStore {
  load(server: string): Promise<SavedAccount | undefined>;
  save(server: string, account: SavedAccount): Promise<void>;
  remove(server: string): Promise<void>;
}

function parse(text: string): SavedAccount | undefined {
  const { name, key, device } = JSON.parse(text);
  if ([name, key, device].every((value) => typeof value === "string" && value))
    return { name, key, device };
}

// Windows encrypts the entry for the current user. See client/src-tauri/src/account_store.rs.
class WindowsAccountStore implements AccountStore {
  async load(server: string) {
    const saved = await invoke<string | null>("load_account", { server });
    return saved ? parse(saved) : undefined;
  }
  async save(server: string, account: SavedAccount) {
    await invoke("save_account", { server, account: JSON.stringify(account) });
  }
  async remove(server: string) {
    await invoke("remove_account", { server });
  }
}

// A browser has no safe place for keys, so there the user signs in again after a reload.
class MemoryAccountStore implements AccountStore {
  private readonly accounts = new Map<string, SavedAccount>();

  async load(server: string) {
    return this.accounts.get(server);
  }
  async save(server: string, account: SavedAccount) {
    this.accounts.set(server, account);
  }
  async remove(server: string) {
    this.accounts.delete(server);
  }
}

export function createAccountStore(): AccountStore {
  return isTauri() && navigator.userAgent.includes("Windows")
    ? new WindowsAccountStore()
    : new MemoryAccountStore();
}
