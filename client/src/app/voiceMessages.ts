import { NAME_LIMIT, ROOM_LIMIT } from "../shared/validation";
import { VoiceError, type VoiceErrorKind } from "../voice";

const messages: Record<VoiceErrorKind, string> = {
  missingFields: "Укажите имя и название комнаты.",
  nameTooLong: `Имя не должно превышать ${NAME_LIMIT} символов.`,
  roomTooLong: `Название комнаты не должно превышать ${ROOM_LIMIT} символов.`,
  disconnected: "Связь с комнатой потеряна. Подключитесь снова.",
  network: "Сервер недоступен. Проверьте адрес и подключение.",
  invalidInput: "Проверьте имя и название комнаты.",
  accessDenied: "Нет доступа к этой комнате.",
  server: "Сервер не смог обработать запрос. Попробуйте позже.",
  invalidResponse: "Сервер вернул некорректные данные для входа. Проверьте адрес сервера.",
  microphone: "Не удалось включить микрофон. Проверьте настройки устройства.",
  activation: "Не удалось запустить голосовую активацию. Проверьте микрофон или выберите другой режим.",
  devices: "Не удалось выбрать устройство. Проверьте подключение или выберите системное устройство.",
  playback: "Не удалось запустить воспроизведение звука. Проверьте разрешения и повторите попытку.",
  iceTimeout:
    "Истекло время поиска сетевого маршрута для звука. Повторите вход или попробуйте другую сеть.",
  connection: "Не удалось подключиться к комнате. Проверьте подключение и повторите попытку.",
  control: "Не удалось выполнить действие. Повторите попытку.",
};

export function errorMessage(error: unknown, requiresInvitation = false): string {
  if (!(error instanceof VoiceError)) return messages.connection;

  // A failed WebSocket handshake exposes no HTTP status to a browser.
  if (requiresInvitation && error.kind === "connection") {
    return "Не удалось подключиться. Проверьте адрес сервера, название комнаты и срок действия приглашения.";
  }
  if (requiresInvitation && error.kind === "accessDenied") {
    return "Проверьте код приглашения для этой комнаты.";
  }

  // Both media capture and playback can fail with NotAllowedError.
  if (error.kind === "microphone" && error.cause instanceof Error) {
    switch (error.cause.name) {
      case "NotAllowedError":
        return "Разрешите доступ к микрофону и попробуйте снова.";
      case "NotFoundError":
        return "Не удалось найти микрофон. Проверьте подключение устройства.";
      case "NotReadableError":
        return "Микрофон недоступен. Проверьте, не занят ли он другим приложением.";
    }
  }
  return messages[error.kind];
}
