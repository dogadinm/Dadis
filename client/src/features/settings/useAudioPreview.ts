import { useEffect, useRef, useState } from "react";
import type { AudioDevices, DeviceList } from "./AudioDevices";

type Test = "input" | "output";

export function useAudioPreview(devices: AudioDevices) {
  const [list, setList] = useState<DeviceList>({ inputs: [], outputs: [] });
  const [listError, setListError] = useState(false);
  const [active, setActive] = useState<Test | null>(null);
  const [level, setLevel] = useState(0);
  const [problem, setProblem] = useState("");
  const reload = useRef<() => void>(() => {});
  const preview = useRef<AbortController | null>(null);

  useEffect(() => {
    let revision = 0;
    async function refresh() {
      const current = ++revision;
      try {
        const items = await devices.list();
        if (revision !== current) return;
        setList(items);
        setListError(false);
      } catch {
        if (revision === current) setListError(true);
      }
    }
    reload.current = refresh;
    void refresh();
    const unsubscribe = devices.watch(refresh);
    return () => {
      revision++;
      unsubscribe();
      preview.current?.abort();
    };
  }, [devices]);

  function stop(message = "") {
    preview.current?.abort();
    preview.current = null;
    setActive(null);
    setProblem(message);
    setLevel(0);
  }

  async function toggle(kind: Test, id: string) {
    stop();
    if (kind === active) return;
    const controller = new AbortController();
    const { signal } = controller;
    preview.current = controller;
    setActive(kind);
    try {
      if (kind === "input") {
        await devices.monitor(
          id,
          signal,
          (value) => {
            if (!signal.aborted) setLevel(value);
          },
          () => {
            if (!signal.aborted) stop("Микрофон отключён. Выберите другой вход.");
          },
        );
        // Device names can become available only after the user grants access.
        if (!signal.aborted) reload.current();
      } else {
        await devices.playTest(id, signal);
        if (!signal.aborted) stop();
      }
    } catch (reason) {
      if (signal.aborted) return;
      if (kind === "output") stop("Не удалось воспроизвести сигнал. Проверьте устройство вывода.");
      else if (
        (reason instanceof DOMException || reason instanceof Error) &&
        reason.name === "NotAllowedError"
      )
        stop("Разрешите доступ к микрофону для проверки.");
      else stop("Микрофон недоступен. Проверьте подключение или выберите другой вход.");
    }
  }

  return {
    list,
    active,
    level,
    toggle,
    stop,
    problem: problem || (listError ? "Список устройств недоступен." : ""),
  };
}
