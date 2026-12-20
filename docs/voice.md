# Голосовой модуль Dadis

[Публичный API](../client/src/voice/index.ts) управляет одной активной комнатой. Ядро написано на TypeScript и использует стандартные `AbortController` и `AbortSignal`. Его можно встроить в другое TypeScript-приложение через исходники. Отдельного npm-пакета пока нет.

## Подключение без React

Пример рассчитан на модуль внутри `client/src`. Браузерный движок LiveKit использует DOM и может запросить доступ к микрофону при входе. Вызывайте `join` по действию пользователя.

```ts
import { VoiceSession } from "./voice";
import { DadisRoomAccessProvider } from "./adapters/DadisRoomAccessProvider";
import { LiveKitEngine } from "./features/voice/engine/LiveKitEngine";

const session = new VoiceSession({
  access: new DadisRoomAccessProvider("http://127.0.0.1:3000"),
  createEngine: (events) => new LiveKitEngine(events),
});

const unsubscribe = session.subscribe(() => {
  const { phase, call, error } = session.getSnapshot();
  console.log(phase, call?.members.length, error?.kind);
});

export async function join() {
  return session.join("gaming", "Alex", { micEnabled: false });
}

export async function close() {
  unsubscribe();
  await session.leave();
}
```

Чтобы использовать ядро без браузера, подключите другой движок. Исполняемый пример с тестовым движком находится в [VoiceSession.test.ts](../client/src/voice/VoiceSession.test.ts). Для проверки из корня проекта выполните `npm.cmd --prefix client run test:voice`. Команда работает в Node.js без микрофона и локальных серверов.

## Контракт сессии

| Действие | Поведение |
| --- | --- |
| `join(room, name)` | Возвращает `true` при успешном входе. При ошибке, отмене или повторном запросе во время активной попытки возвращает `false`. Для перехода сначала дождитесь `leave()`. |
| `join(room, name, { micEnabled: false })` | Вход без захвата микрофона. Для начала передачи вызовите `setMicEnabled(true)`. Без опций микрофон включается при входе. |
| `leave()` | Отменяет запрос доступа, закрывает движок и освобождает комнату. Повторный вызов во время закрытия ожидает ту же операцию. |
| `getSnapshot()` | Возвращает текущее состояние. Ссылка сохраняется до следующего изменения. Поля `phase`, `busy`, `call` и `error` доступны только для чтения. |
| `subscribe(listener)` | Уведомляет об изменениях. Возвращает функцию отписки. Отписка сама по себе не закрывает звонок. |
| `setMicEnabled(on)` | Включает или выключает микрофон. Явное включение также восстанавливает входящий звук. |
| `setDeafened(on)` | При отключении звука сначала выключает микрофон. Возврат звука оставляет микрофон выключенным. |
| `setUserVolume(id, value)` | Настраивает громкость участника от 0 до 1. Идентификатор берётся из `call.members`. |
| `retryPlayback()` | Повторяет запуск воспроизведения после действия пользователя, если `call.playbackBlocked` равно `true`. |
| `clearError()` | Сбрасывает последнюю ошибку. Для локализации используйте `error.kind`. |

Состояния звонка — `disconnected`, `connecting`, `connected`, `reconnecting`, `disconnecting`. Во время переподключения сессия сохраняет сведения о комнате. Состояние микрофона возвращает `isMicEnabled(call)`. Для кнопок микрофона и звука учитывайте `busy` и доступность фазы `connected`.

## Как заменить часть реализации

- **Доступ к комнате.** Реализуйте [RoomAccessProvider](../client/src/voice/RoomAccessProvider.ts). Метод `request` получает комнату, имя и сигнал отмены. Верните нормализованные `room`, `name`, а также адрес и токен. Учитывайте сигнал при запросах. Ядро передаёт реквизиты подключения только движку.
- **Голосовой движок.** Реализуйте [VoiceEngine](../client/src/voice/VoiceEngine.ts). Фабрика должна создавать новый движок после каждого успешного запроса доступа. Учитывайте `options.micEnabled` в `join(url, token, options)` до запроса микрофона. При выключенной опции входящий звук должен работать без местной аудиодорожки. При входе передайте начальное состояние в `onChange` до завершения `join`. Далее публикуйте новые снимки при изменениях. При окончательном обрыве освободите ресурсы и вызовите `onDisconnected`. При вызове `leave` остановите в том числе дорожки, полученные после отмены.
- **Настройки.** Реализуйте [SettingsStore](../client/src/features/settings/SettingsStore.ts) и передайте его в `App`. В Dadis имя и комната сохраняются после успешного входа. Приложение без сохранения настроек может использовать одно ядро.
- **Интерфейс.** В React хук `useVoiceSession` подписывает компонент-владелец и вызывает `leave` при размонтировании. Дочерним компонентам передавайте данные и обработчики. Для другого интерфейса используйте `subscribe` и `getSnapshot` напрямую.

## Правила добавления модулей

Выбирайте зависимости в [main.tsx](../client/src/main.tsx). Новый движок или способ получения доступа реализуйте за существующим интерфейсом. Специфичные для Dadis правила и тексты оставляйте в адаптерах и интерфейсе. При изменении публичного API обновляйте `voice/index.ts`, примеры и тесты.

Команда `npm.cmd --prefix client run lint` проверяет границы импортов. Код ядра может импортировать только собственные модули. Внешние потребители используют публичный индекс. Компоненты и хуки получают реализации извне. Правила находятся в [eslint.config.js](../client/eslint.config.js) и [eslint-layers.js](../client/eslint-layers.js).
