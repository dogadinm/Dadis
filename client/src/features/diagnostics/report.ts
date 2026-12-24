import type { Diagnostics, DiagnosticEvent, DiagnosticSource } from "./Diagnostics";
import type { Traffic } from "./traffic";

const sources: Record<DiagnosticSource, string> = {
  call: "Звонок",
  lobby: "Лобби",
  account: "Аккаунт",
  connection: "Связь",
};

export function metrics(traffic: Traffic, reconnects: number): [label: string, value: string][] {
  const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1) + " МБ";
  const { rttMs, lossPercent, route } = traffic;
  return [
    ["Отправлено", megabytes(traffic.sentBytes)],
    ["Получено", megabytes(traffic.receivedBytes)],
    ["Задержка до сервера", rttMs === null ? "—" : `${rttMs} мс`],
    ["Потери пакетов", lossPercent === null ? "—" : lossPercent.toFixed(1) + "%"],
    ["Маршрут", route ?? "—"],
    ["Переподключения", String(reconnects)],
  ];
}

export function eventLine({ at, source, text }: DiagnosticEvent) {
  return `${at.toLocaleTimeString("ru-RU")} ${sources[source]}: ${text}`;
}

// Plain text that a friend can paste into any messenger.
export function createReport(diagnostics: Diagnostics) {
  const { version, system } = diagnostics.environment;
  const { traffic, reconnects, events } = diagnostics.getSnapshot();
  return [
    `Dadis ${version}, ${new Date().toISOString()}`,
    system,
    "",
    ...metrics(traffic, reconnects).map(([label, value]) => `${label}: ${value}`),
    "",
    ...events.map(eventLine),
  ].join("\n");
}
