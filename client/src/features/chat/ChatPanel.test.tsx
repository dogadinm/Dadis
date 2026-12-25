// @vitest-environment jsdom
import { useSyncExternalStore } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatSnapshot } from "./Chat";
import { ChatPanel } from "./ChatPanel";
import { fakeChat, item } from "./fakeChat";

beforeEach(() => {
  // JSDOM does not scroll.
  Element.prototype.scrollTo = vi.fn() as typeof Element.prototype.scrollTo;
});
afterEach(cleanup);

function setup(content: Partial<ChatSnapshot> = {}, drafts = new Map<string, string>()) {
  const chat = fakeChat(content);
  chat.open("games");
  function Owner() {
    const state = useSyncExternalStore(chat.subscribe, chat.getSnapshot);
    const group = { id: "games", name: "Игры" };
    return (
      <ChatPanel
        chat={chat}
        state={state}
        group={group}
        name="Вася"
        drafts={drafts}
        onClose={chat.close}
      />
    );
  }
  const { unmount } = render(<Owner />);
  const input = screen.getByLabelText<HTMLTextAreaElement>("Сообщение");
  return { chat, input, drafts, unmount };
}

const button = (name: string) => screen.getByRole("button", { name });

it("sends with Enter, keeps Shift+Enter for a new line and remembers an unfinished text", () => {
  const { chat, input, drafts, unmount } = setup();
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.change(input, { target: { value: "  Привет " } });
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(chat.send).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(chat.send).toHaveBeenCalledExactlyOnceWith("Привет");
  expect(input.value).toBe("");

  fireEvent.change(input, { target: { value: "Не до" } });
  unmount();
  expect(setup({}, drafts).input.value).toBe("Не до");
});

it("shows how much of a text is too long and does not send it", () => {
  const { chat, input } = setup();
  fireEvent.change(input, { target: { value: "🎧".repeat(2003) } });
  expect(screen.getByRole("alert").textContent).toBe("−3");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(chat.send).not.toHaveBeenCalled();
});

it("deletes an own message after a confirmation and offers nothing for others", () => {
  const { chat } = setup({ items: [item("чужое"), item("моё", { own: true })] });
  expect(screen.getAllByRole("button", { name: "Удалить сообщение" })).toHaveLength(1);
  expect(screen.getByText("Вася")).toBeTruthy();
  fireEvent.click(button("Удалить сообщение"));
  fireEvent.blur(button("Точно удалить сообщение"));
  fireEvent.click(button("Удалить сообщение"));
  expect(chat.remove).not.toHaveBeenCalled();
  fireEvent.click(button("Точно удалить сообщение"));
  expect(chat.remove).toHaveBeenCalledExactlyOnceWith("моё");
});

it("offers to repeat what failed", () => {
  const failed = item("потеряно", { own: true, state: "failed" });
  const { chat } = setup({ items: [failed], phase: "failed", error: "network" });
  fireEvent.click(button("Повторить"));
  expect(chat.resend).toHaveBeenCalledExactlyOnceWith("потеряно");
  fireEvent.click(button("Убрать"));
  expect(chat.discard).toHaveBeenCalledExactlyOnceWith("потеряно");
  fireEvent.click(button("Загрузить снова"));
  expect(chat.reload).toHaveBeenCalledOnce();
});

it("opens links outside and shows any other markup as text", () => {
  const text = '<img src="x"> https://dadis.test/a';
  setup({ items: [item("ссылка", { text })] });
  const link = screen.getByRole("link");
  expect(link.getAttribute("href")).toBe("https://dadis.test/a");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.parentElement?.textContent).toBe(text);
});
