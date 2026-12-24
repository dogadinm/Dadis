// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UpdateBanner } from "./UpdateBanner";

afterEach(cleanup);

const found = { starting: false, version: "0.5.1", progress: null, failed: false };

it("offers a new version, but not during a call", () => {
  const install = vi.fn();
  const { rerender, container } = render(
    <UpdateBanner state={{ ...found, version: null }} inCall={false} onInstall={install} />,
  );
  expect(container.innerHTML).toBe("");

  rerender(<UpdateBanner state={found} inCall onInstall={install} />);
  expect(screen.getByRole("status").textContent).toContain("после звонка");
  fireEvent.click(screen.getByRole("button"));
  expect(install).not.toHaveBeenCalled();

  rerender(<UpdateBanner state={found} inCall={false} onInstall={install} />);
  expect(screen.getByRole("status").textContent).toContain("0.5.1");
  fireEvent.click(screen.getByRole("button", { name: "Обновить" }));
  expect(install).toHaveBeenCalledOnce();

  rerender(<UpdateBanner state={{ ...found, progress: 40 }} inCall={false} onInstall={install} />);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "40%" }).disabled).toBe(true);
});
