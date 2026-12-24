import { TEXT_LIMIT } from "../../shared/validation";
import type { ChatError } from "./Chat";

export const chatMessages: Record<ChatError, string> = {
  invalid_message: `В сообщении может быть от 1 до ${TEXT_LIMIT} символов.`,
  missing: "Эту группу уже удалили.",
  not_yours: "Удалить можно только своё сообщение.",
  signed_out: "Войдите в аккаунт ещё раз.",
  rate_limited: "Слишком много сообщений. Подождите несколько секунд.",
  server: "Сервер не ответил на запрос чата. Попробуйте ещё раз.",
  network: "Нет связи с сервером. Проверьте интернет.",
  unsupported: "На сервере пока нет чата. Его нужно обновить.",
};
