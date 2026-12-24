// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccountStore, SavedAccount } from "../platform/accountStore";
import { DadisAccount } from "./DadisAccount";

const origin = "https://voice.example.test";
const code = "test-lobby-code_1234";
const key = "DADIS-7K4M-X9PQ-2HTR-W6NB-E3VC";
const saved: SavedAccount = { name: "Вася", key, device: "device-key" };
const profile = { id: "dd6c439a-fad2-4726-bc75-f7af3c8dd4b1", name: "Вася" };

const request = vi.fn<typeof fetch>();
let store: { [Name in keyof AccountStore]: ReturnType<typeof vi.fn<AccountStore[Name]>> };
let account: DadisAccount;

function answer(status: number, body: unknown) {
  request.mockResolvedValueOnce(Response.json(body, { status }));
}

function sent(index = -1) {
  const [url, options] = request.mock.calls.at(index)!;
  const { method, headers, body } = options!;
  return { method, path: (url as URL).pathname, headers, body: body && JSON.parse(String(body)) };
}

const phase = (expected: string) => vi.waitFor(() => expect(account.getSnapshot().phase).toBe(expected));

async function opened(entry?: SavedAccount) {
  store.load.mockResolvedValue(entry);
  account.open();
  await phase(entry ? "signed-in" : "signed-out");
}

beforeEach(() => {
  vi.stubGlobal("fetch", request.mockReset().mockRejectedValue(new TypeError("offline")));
  store = {
    load: vi.fn(async () => undefined),
    save: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
  };
  account = new DadisAccount(origin, store, code);
});

afterEach(() => {
  account.close();
  vi.unstubAllGlobals();
});

it("creates an account from a name and remembers it on this computer", async () => {
  await opened();
  answer(200, { profile, key, device: "device-key" });
  account.create(" Вася ");
  await phase("signed-in");
  expect(sent()).toEqual({
    method: "POST",
    path: "/v1/account",
    headers: { Authorization: "Bearer l1." + code, "Content-Type": "application/json" },
    body: { name: "Вася" },
  });
  expect(store.save).toHaveBeenCalledExactlyOnceWith(origin, saved);
  expect(account.getSnapshot()).toEqual({
    phase: "signed-in",
    name: "Вася",
    fresh: true,
    error: null,
  });
  // Credentials are available only on request.
  expect(account.key()).toBe(key);
  expect(account.token()).toBe("u1.device-key");
  account.confirmKey();
  expect(account.getSnapshot().fresh).toBe(false);
});

it("enters an existing account with its key", async () => {
  await opened();
  answer(401, { code: "invalid_key" });
  account.signIn("wrong");
  await vi.waitFor(() => expect(account.getSnapshot().error).toBe("invalid_key"));
  expect(account.getSnapshot().phase).toBe("signed-out");

  answer(200, { profile, key, device: "second" });
  account.signIn(` ${key} `);
  await phase("signed-in");
  expect(sent()).toMatchObject({ path: "/v1/session", body: { key } });
  expect(account.getSnapshot()).toMatchObject({ name: "Вася", fresh: false });
});

it("is signed in from the start and takes a name changed on another computer", async () => {
  answer(200, { ...profile, name: "Василий" });
  await opened(saved);
  await vi.waitFor(() => expect(account.getSnapshot().name).toBe("Василий"));
  expect(sent()).toMatchObject({
    method: "GET",
    path: "/v1/account",
    headers: { Authorization: "Bearer u1.device-key" },
  });
  expect(store.save).toHaveBeenCalledWith(origin, { ...saved, name: "Василий" });
});

it("stays signed in without a connection but not after the server has forgotten it", async () => {
  await opened(saved);
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(account.getSnapshot()).toMatchObject({ phase: "signed-in", error: null });

  answer(401, { code: "signed_out" });
  account.check();
  await phase("signed-out");
  expect(account.getSnapshot().error).toBe("signed_out");
  expect(account.token()).toBeUndefined();
  expect(store.remove).toHaveBeenCalledWith(origin);
});

it("reports why a name was refused and keeps the old one", async () => {
  await opened(saved);
  answer(409, { code: "name_taken" });
  expect(await account.rename("Петя")).toBe("name_taken");
  expect(account.getSnapshot().name).toBe("Вася");
  answer(200, { ...profile, name: "Петя" });
  expect(await account.rename(" Петя ")).toBeNull();
  expect(sent()).toMatchObject({ method: "PATCH", body: { name: "Петя" } });
  expect(account.getSnapshot().name).toBe("Петя");
});

it("replaces the key and saves the new one", async () => {
  await opened(saved);
  answer(200, { key: "DADIS-NEW" });
  expect(await account.replaceKey()).toBeNull();
  expect(sent()).toMatchObject({ method: "POST", path: "/v1/account/key" });
  expect(account.key()).toBe("DADIS-NEW");
  expect(store.save).toHaveBeenLastCalledWith(origin, { ...saved, key: "DADIS-NEW" });
});

it("signs out even without a connection", async () => {
  await opened(saved);
  account.signOut();
  expect(sent()).toMatchObject({
    method: "DELETE",
    path: "/v1/session",
    headers: { Authorization: "Bearer u1.device-key" },
  });
  expect(account.getSnapshot()).toMatchObject({ phase: "signed-out", error: null });
  expect(store.remove).toHaveBeenCalledWith(origin);
});

it("warns when Windows could not save a new account", async () => {
  await opened();
  store.save.mockRejectedValue(new Error("denied"));
  answer(200, { profile, key, device: "device-key" });
  account.create("Вася");
  await phase("signed-in");
  expect(account.getSnapshot().error).toBe("storage");
});

it("refuses bad input and unexpected answers", async () => {
  account = new DadisAccount(origin, store, "short");
  await opened();
  account.create("Вася");
  expect(account.getSnapshot().error).toBe("invalid_code");
  account.create(" ");
  expect(account.getSnapshot().error).toBe("invalid_name");
  expect(request).not.toHaveBeenCalled();

  account = new DadisAccount(origin, store, code);
  await opened();
  for (const [status, body, error] of [
    [200, { profile: { id: "1" }, key, device: "x" }, "server"],
    [200, null, "server"],
    [500, { code: "toString" }, "server"],
    [409, { code: "limit" }, "limit"],
  ] as const) {
    answer(status, body);
    account.create("Вася");
    await phase("signed-out");
    expect(account.getSnapshot().error).toBe(error);
  }
});

it("ignores an answer that arrives after closing", async () => {
  await opened();
  let respond!: (response: Response) => void;
  request.mockReturnValueOnce(new Promise((resolve) => (respond = resolve)));
  account.create("Вася");
  account.close();
  respond(Response.json({ profile, key, device: "x" }));
  await new Promise((resolve) => setTimeout(resolve));
  expect(account.getSnapshot().phase).toBe("signing-in");
});
