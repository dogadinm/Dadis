// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account, AccountSnapshot } from "./Account";
import { AccountEntry } from "./AccountEntry";
import { AccountKey } from "./AccountKey";

// The background draws on a canvas, which JSDOM does not implement.
vi.mock("../../shared/art/Landscape", () => ({ Landscape: () => null }));

const key = "DADIS-7K4M-X9PQ-2HTR-W6NB-E3VC";
const signedOut: AccountSnapshot = { phase: "signed-out", name: "", fresh: false, error: null };

function fakeAccount() {
  return {
    getSnapshot: () => signedOut,
    subscribe: () => () => {},
    open: vi.fn(),
    close: vi.fn(),
    create: vi.fn(),
    signIn: vi.fn(),
    check: vi.fn(),
    rename: vi.fn<Account["rename"]>(async () => null),
    replaceKey: vi.fn<Account["replaceKey"]>(async () => null),
    signOut: vi.fn(),
    confirmKey: vi.fn(),
    clearError: vi.fn(),
    key: () => key,
    token: () => "u1.device",
  } satisfies Account;
}

let account: ReturnType<typeof fakeAccount>;

beforeEach(() => {
  account = fakeAccount();
});
afterEach(cleanup);

function entry(state: Partial<AccountSnapshot> = {}, pinnedServer = true) {
  render(
    <AccountEntry
      account={account}
      state={{ ...signedOut, ...state }}
      initialName=""
      pinnedServer={pinnedServer}
    />,
  );
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("needs only a name the first time", () => {
  entry();
  expect(screen.queryByLabelText("Код лобби")).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Войти" }).disabled).toBe(true);
  type("Ваше имя", " Вася ");
  press("Войти");
  expect(account.create).toHaveBeenCalledExactlyOnceWith("Вася", "");
});

it("lets a person with a key into an existing account", () => {
  entry({ error: "name_taken" });
  expect(screen.getByRole("alert").textContent).toContain("уже занято");
  press("Уже были в Dadis? Войти по ключу");
  expect(account.clearError).toHaveBeenCalledOnce();
  type("Ваш ключ", key);
  press("Войти");
  expect(account.signIn).toHaveBeenCalledExactlyOnceWith(key, "");
  expect(account.create).not.toHaveBeenCalled();
});

it("asks for the lobby code when the application does not know it", () => {
  entry({}, false);
  type("Ваше имя", "Вася");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Войти" }).disabled).toBe(true);
  type("Код лобби", "code");
  press("Войти");
  expect(account.create).toHaveBeenCalledWith("Вася", "code");
});

it("shows the key of a new account once", () => {
  entry({ phase: "signed-in", name: "Вася", fresh: true });
  expect(screen.getByText(key)).toBeTruthy();
  press("Продолжить");
  expect(account.confirmKey).toHaveBeenCalledOnce();
});

it("keeps the key hidden in the settings until asked", async () => {
  render(<AccountKey account={account} inCall={false} onSignOut={() => {}} />);
  expect(screen.queryByText(key)).toBeNull();
  press("Показать");
  expect(screen.getByText(key)).toBeTruthy();
  press("Скрыть");
  expect(screen.queryByText(key)).toBeNull();
});

it("asks before replacing the key and explains a failure", async () => {
  render(<AccountKey account={account} inCall={false} onSignOut={() => {}} />);
  press("Заменить");
  expect(account.replaceKey).not.toHaveBeenCalled();
  press("Отмена");
  press("Заменить");
  account.replaceKey.mockResolvedValueOnce("network");
  press("Заменить");
  expect((await screen.findByRole("alert")).textContent).toContain("Сервер не отвечает");
  expect(account.replaceKey).toHaveBeenCalledOnce();
});

it("signs out only after a confirmation and not during a call", () => {
  const onSignOut = vi.fn();
  const { rerender } = render(<AccountKey account={account} inCall onSignOut={onSignOut} />);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Выйти" }).disabled).toBe(true);
  rerender(<AccountKey account={account} inCall={false} onSignOut={onSignOut} />);
  press("Выйти");
  expect(account.signOut).not.toHaveBeenCalled();
  press("Выйти");
  expect(account.signOut).toHaveBeenCalledOnce();
  expect(onSignOut).toHaveBeenCalledOnce();
});
