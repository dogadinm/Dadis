import type { Account, AccountError, AccountSnapshot } from "../../features/account/Account";
import type {
  AccountErrorCode,
  AccountKey,
  AccountName,
  Profile,
  SignedIn,
} from "../../shared/protocol.generated";
import { normalizeServerUrl } from "../../shared/serverUrl";
import { trimJoinValue } from "../../shared/validation";
import type { AccountStore, SavedAccount } from "../platform/accountStore";
import { lobbyToken } from "./accessCodes";
import { isValidName } from "./lobbyProtocol";

const requestTimeout = 15_000;
const signedOut: AccountSnapshot = { phase: "signed-out", name: "", fresh: false, error: null };

// The compiler requires this list to match the server's codes exactly.
const errorCodes: Record<AccountErrorCode, true> = {
  invalid_name: true,
  name_taken: true,
  limit: true,
  invalid_key: true,
  invalid_code: true,
  signed_out: true,
  rate_limited: true,
  server: true,
};

class Failure extends Error {
  constructor(readonly code: AccountError) {
    super(code);
  }
}

function text(value: unknown): value is string {
  return typeof value === "string" && !!value;
}

function readProfile(value: Partial<Profile> | undefined) {
  if (!text(value?.id) || !text(value.name)) throw new Failure("server");
  return value.name;
}

function readKey(value: Partial<AccountKey>) {
  if (!text(value.key)) throw new Failure("server");
  return value.key;
}

// Keeps this computer signed in. The server owns names and keys, this class only remembers them.
export class DadisAccount implements Account {
  private readonly origin: string;
  private readonly listeners = new Set<() => void>();
  private state: AccountSnapshot = { ...signedOut, phase: "loading" };
  private work = new AbortController();
  #saved?: SavedAccount;

  constructor(
    server: string,
    private readonly store: AccountStore,
    // The code built into Dadis.exe for friends. It replaces the one that a user would enter.
    private readonly pinnedCode?: string,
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

  key = () => this.#saved?.key;

  token = () => this.#saved && "u1." + this.#saved.device;

  open = () => {
    this.work.abort();
    this.work = new AbortController();
    void this.restore(this.work.signal);
  };

  close = () => this.work.abort();

  clearError = () => {
    if (this.state.error) this.update({ error: null });
  };

  confirmKey = () => this.update({ fresh: false, error: null });

  create = (name: string, lobbyCode: string) => {
    const user = trimJoinValue(name);
    if (!isValidName(user)) return this.update({ error: "invalid_name" });
    void this.enter("/v1/account", { name: user } satisfies AccountName, lobbyCode, true);
  };

  signIn = (key: string, lobbyCode: string) => {
    void this.enter("/v1/session", { key: key.trim() } satisfies AccountKey, lobbyCode, false);
  };

  check = () => {
    if (!this.#saved) return;
    // Without a connection the lobby reports the problem, so other failures are not shown here.
    void this.change(async (saved) => {
      const name = readProfile(await this.request<Profile>("GET", "/v1/account"));
      return { ...saved, name };
    });
  };

  rename = (name: string) =>
    this.change(async (saved) => {
      const body: AccountName = { name: trimJoinValue(name) };
      const renamed = readProfile(await this.request<Profile>("PATCH", "/v1/account", body));
      return { ...saved, name: renamed };
    });

  replaceKey = () =>
    this.change(async (saved) => ({
      ...saved,
      key: readKey(await this.request<AccountKey>("POST", "/v1/account/key")),
    }));

  signOut = () => {
    // The user leaves even without a connection. Then the server keeps an unused device.
    void this.request("DELETE", "/v1/session").catch(() => {});
    void this.forget(null);
  };

  private async restore(signal: AbortSignal) {
    const saved = await this.store.load(this.origin).catch(() => undefined);
    if (signal.aborted) return;
    this.#saved = saved;
    if (!saved) return this.update(signedOut);
    // Enter at once with the known name and verify it meanwhile.
    this.update({ ...signedOut, phase: "signed-in", name: saved.name });
    this.check();
  }

  private async enter(path: string, body: object, lobbyCode: string, fresh: boolean) {
    if (this.state.phase !== "signed-out") return;
    const token = lobbyToken(this.pinnedCode ?? lobbyCode.trim());
    if (!token) return this.update({ error: "invalid_code" });
    const { signal } = this.work;
    this.update({ phase: "signing-in", error: null });
    try {
      const answer = await this.request<SignedIn>("POST", path, body, token);
      const { device } = answer;
      if (!text(device)) throw new Failure("server");
      const saved = { name: readProfile(answer.profile), key: readKey(answer), device };
      const stored = await this.keep(saved);
      signal.throwIfAborted();
      this.update({ phase: "signed-in", fresh, error: stored ? null : "storage" });
    } catch (error) {
      if (signal.aborted) return;
      this.update({ phase: "signed-out", error: codeOf(error) });
    }
  }

  // Apply one change that the server has accepted.
  private async change(work: (saved: SavedAccount) => Promise<SavedAccount>) {
    const saved = this.#saved;
    if (!saved) return "signed_out";
    try {
      const next = await work(saved);
      // The user has signed out or changed something else meanwhile.
      if (this.#saved !== saved) return null;
      if (next.name !== saved.name || next.key !== saved.key) await this.keep(next);
      return null;
    } catch (error) {
      const code = codeOf(error);
      if (code === "signed_out" && this.#saved === saved) await this.forget(code);
      return code;
    }
  }

  private async keep(saved: SavedAccount) {
    this.#saved = saved;
    this.update({ name: saved.name });
    return this.store.save(this.origin, saved).then(
      () => true,
      () => false,
    );
  }

  private async forget(error: AccountError | null) {
    this.#saved = undefined;
    this.update({ ...signedOut, error });
    await this.store.remove(this.origin).catch(() => {});
  }

  private async request<T>(method: string, path: string, body?: object, token = this.token()) {
    const signal = AbortSignal.any([this.work.signal, AbortSignal.timeout(requestTimeout)]);
    let status: number;
    let answer: unknown;
    try {
      const response = await fetch(new URL(path, this.origin), {
        method,
        headers: {
          Authorization: "Bearer " + token,
          ...(body && { "Content-Type": "application/json" }),
        },
        body: body && JSON.stringify(body),
        credentials: "omit",
        redirect: "error",
        signal,
      });
      status = response.status;
      if (status === 204) return {} as Partial<T>;
      answer = await response.json();
    } catch {
      throw new Failure("network");
    }
    if (!answer || typeof answer !== "object") throw new Failure("server");
    if (status === 200) return answer as Partial<T>;
    const code = "code" in answer && answer.code;
    const known = typeof code === "string" && Object.hasOwn(errorCodes, code);
    throw new Failure(known ? (code as AccountErrorCode) : "server");
  }

  private update(changes: Partial<AccountSnapshot>) {
    this.state = { ...this.state, ...changes };
    for (const listener of this.listeners) listener();
  }
}

function codeOf(error: unknown): AccountError {
  return error instanceof Failure ? error.code : "server";
}
