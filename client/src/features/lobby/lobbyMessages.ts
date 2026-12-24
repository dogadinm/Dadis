import { GROUP_LIMIT, NAME_LIMIT } from "../../shared/validation";
import type { LobbyError } from "./Lobby";

export const lobbyMessages: Record<LobbyError, string> = {
  invalid_name: `Введите от 1 до ${NAME_LIMIT} символов без переносов строк.`,
  signed_out: "Войдите в аккаунт ещё раз.",
  duplicate: "Группа с таким названием уже есть.",
  limit: `В лобби уже ${GROUP_LIMIT} группы.`,
  missing: "Эта группа уже удалена.",
  invalid_message: "Сервер не поддерживает эту версию лобби.",
  rate_limited: "Слишком много запросов. Попробуйте через минуту.",
  server: "Сервер не смог обновить группы. Попробуйте ещё раз.",
  connection: "Не удалось подключиться. Проверьте интернет и адрес сервера.",
  timeout: "Сервер долго не отвечает. Попробуйте ещё раз.",
};
