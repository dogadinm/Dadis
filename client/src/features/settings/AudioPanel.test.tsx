// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AudioDevices } from "./AudioDevices";
import { AudioPanel } from "./AudioPanel";
import { defaultAudio } from "./SettingsStore";

afterEach(cleanup);

function setup(supportsOutput = true) {
  const unsubscribe = vi.fn();
  const devices = {
    supportsOutput,
    watch: vi.fn<AudioDevices["watch"]>(() => unsubscribe),
    list: vi.fn<AudioDevices["list"]>(async () => ({
      inputs: [{ id: "usb", label: "USB mic" }],
      outputs: [],
    })),
    monitor: vi.fn<AudioDevices["monitor"]>(async () => {}),
    playTest: vi.fn<AudioDevices["playTest"]>(async () => {}),
  } satisfies AudioDevices;
  const onChange = vi.fn();
  const { unmount } = render(
    <AudioPanel
      devices={devices}
      value={{ ...defaultAudio, inputId: "usb" }}
      micOn={false}
      globalKey={false}
      onChange={onChange}
    />,
  );
  const test = () => fireEvent.click(screen.getByRole("button", { name: "Проверить микрофон" }));
  return { devices, onChange, test, unmount, unsubscribe };
}

it("does not capture on opening or replace the saved device after unplugging it", async () => {
  const { devices, onChange, unmount, unsubscribe } = setup();
  await screen.findByText("USB mic");
  expect(devices.monitor).not.toHaveBeenCalled();
  devices.list.mockResolvedValueOnce({ inputs: [], outputs: [] });
  await act(async () => devices.watch.mock.calls[0][0]());
  await screen.findByText("Сохранённое устройство недоступно");
  expect(onChange).not.toHaveBeenCalled();
  expect((screen.getByLabelText("Микрофон") as HTMLSelectElement).value).toBe("usb");
  unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it("stops a preview on output test and ignores late meter callbacks", async () => {
  const { devices, test, unmount } = setup(false);
  await screen.findByText("USB mic");
  expect((screen.getByLabelText("Наушники и динамики") as HTMLSelectElement).disabled).toBe(true);
  test();
  await waitFor(() => expect(devices.list).toHaveBeenCalledTimes(2));
  const [id, signal, level, ended] = devices.monitor.mock.calls[0];
  expect(id).toBe("usb");
  act(() => level(0.1));
  expect(screen.getByRole("meter").getAttribute("aria-valuenow")).toBe("-20");
  devices.playTest.mockImplementationOnce(() => new Promise(() => {}));
  fireEvent.click(screen.getByRole("button", { name: "Проверить звук" }));
  expect(signal.aborted).toBe(true);
  act(() => {
    level(1);
    ended?.();
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("meter").getAttribute("aria-valuenow")).toBe("-60");
  const [output, playback] = devices.playTest.mock.calls[0];
  expect(output).toBe("");
  unmount();
  expect(playback.aborted).toBe(true);
});

it("allows retry after denied access and stops the running meter on close", async () => {
  const { devices, test, unmount } = setup();
  await screen.findByText("USB mic");
  devices.monitor.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
  test();
  expect((await screen.findByRole("alert")).textContent).toContain("Разрешите доступ");
  test();
  expect(screen.queryByRole("alert")).toBeNull();
  const signal = devices.monitor.mock.calls[1][1];
  unmount();
  expect(signal.aborted).toBe(true);
});
