// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AudioDevices } from "./AudioDevices";
import { AudioPanel } from "./AudioPanel";
import { defaultAudio, type AudioSettings } from "./SettingsStore";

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
  const onChange = vi.fn<(next: AudioSettings) => void>();
  const panel = (value: AudioSettings) => (
    <AudioPanel devices={devices} value={value} micOn={false} globalKey={false} onChange={onChange} />
  );
  const { unmount, rerender } = render(panel({ ...defaultAudio, inputId: "usb" }));
  const applyDraft = () => rerender(panel(onChange.mock.lastCall![0]));
  const test = () => fireEvent.click(screen.getByRole("button", { name: "Проверить микрофон" }));
  return { devices, onChange, applyDraft, test, unmount, unsubscribe };
}

it("previews the threshold without committing or restarting microphone capture", async () => {
  const { devices, test, onChange, applyDraft } = setup();
  await screen.findByText("USB mic");
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "По голосу" }));
  applyDraft();
  const slider = screen.getByRole("slider", { name: "Порог активации" }) as HTMLInputElement;
  expect(slider.valueAsNumber).toBe(-38);
  expect(slider.min).toBe("-60");
  expect(slider.max).toBe("-10");
  expect(devices.monitor).not.toHaveBeenCalled();

  test();
  await waitFor(() => expect(devices.list).toHaveBeenCalledTimes(2));
  const [, signal, level] = devices.monitor.mock.calls[0];
  act(() => level(0.01));
  const meter = screen.getByRole("meter");
  expect(meter.getAttribute("aria-valuetext")).toContain("ниже порога");
  fireEvent.change(slider, { target: { value: "-45" } });
  expect(onChange).toHaveBeenLastCalledWith({
    ...defaultAudio,
    inputId: "usb",
    mode: "voice",
    thresholdDb: -45,
  });
  applyDraft();
  expect(meter.getAttribute("aria-valuetext")).toContain("выше порога");
  expect(screen.getByText("-45 дБ")).toBeTruthy();
  expect(devices.monitor).toHaveBeenCalledOnce();
  expect(signal.aborted).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Нажми и говори" }));
  applyDraft();
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.getByLabelText<HTMLSelectElement>("Клавиша").value).toBe("F8");
  fireEvent.click(screen.getByRole("button", { name: "По голосу" }));
  applyDraft();
  expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe("-45 дБ");
});

it("offers a key for the microphone outside push-to-talk", () => {
  const { onChange, applyDraft } = setup();
  const select = () => screen.getByLabelText<HTMLSelectElement>("Клавиша");
  expect(select().value).toBe("");
  fireEvent.change(select(), { target: { value: "Mouse4" } });
  expect(onChange).toHaveBeenLastCalledWith({ ...defaultAudio, inputId: "usb", muteKey: "Mouse4" });
  applyDraft();
  fireEvent.change(select(), { target: { value: "" } });
  expect(onChange.mock.lastCall![0].muteKey).toBeUndefined();
});

it("does not mistake silence for a voice at the lowest threshold", async () => {
  const { devices, test, applyDraft } = setup();
  await screen.findByText("USB mic");
  fireEvent.click(screen.getByRole("button", { name: "По голосу" }));
  applyDraft();
  fireEvent.change(screen.getByRole("slider"), { target: { value: "-60" } });
  applyDraft();
  test();
  await waitFor(() => expect(devices.list).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("meter").getAttribute("aria-valuetext")).toContain("ниже порога");
});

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
