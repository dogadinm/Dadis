# Голосовой модуль Dadis

[Публичный API](../client/src/voice/index.ts) управляет одной активной комнатой. Ядро написано на TypeScript и использует стандартные `AbortController` и `AbortSignal`. Его можно встроить в другое TypeScript-приложение через исходники. Отдельного npm-пакета пока нет.

## Выбор движка

[В точке сборки приложения](../client/src/main.tsx) регистрируется пара `createAccess` и `createEngine` вместе с признаком `requiresInvitation` и необязательной фабрикой `createLobby`. Сборка для друзей закрепляет Cloudflare и адрес Worker. В браузере и при локальной разработке [выбор подключения](../client/src/adapters/voiceBackend.ts) зависит от адреса. В режиме `auto` для `localhost` и `127.0.0.1` выбирается `livekit`, для внешних адресов HTTPS — `cloudflare`. В режиме ручного входа адрес можно менять после выхода из звонка и лобби.

Для проверки конкретной реализации при сборке задайте `VITE_DADIS_VOICE_BACKEND=cloudflare` или `livekit`. Это нужно, например, для локального эмулятора Worker или внешнего сервера LiveKit со старым API Dadis. Выбор действует на всю сборку. Для обычной сборки оставьте переменную пустой. Для сборки с автоматическим входом укажите адрес в локальном `client/worker.txt` по [образцу](../client/worker.txt.example). Переопределение `VITE_DADIS_SERVER_URL` в тестовой автоматической сборке требует отдельного кода. См. [инструкцию](cloudflare.md).

## Подключение без React

Пример облачного клиента с обработкой звука Dadis. Передавайте в `join` идентификатор группы и результат `lobby.voiceToken(id)` только при выборе существующей группы. Для прямого подключения без лобби используются имя комнаты и подписанное приглашение. Коды остаются в адаптерах и не попадают в снимок состояния звонка.

```ts
import { VoiceSession } from "./voice";
import { DadisVoiceAccess } from "./adapters/dadis/DadisVoiceAccess";
import { DadisTransport } from "./features/voice/engine/dadis/DadisTransport";
import { RtcVoiceEngine } from "./features/voice/engine/rtc/RtcVoiceEngine";

export function createCall(server: string) {
  const session = new VoiceSession({
    access: new DadisVoiceAccess(server),
    createEngine: events => new RtcVoiceEngine(events, callbacks => new DadisTransport(callbacks)),
  });
  return {
    session,
    join: (room: string, name: string, invitation: string) =>
      session.join(room, name, { micEnabled: false, invitation }),
  };
}
```

### Локальный звонок через LiveKit

Пример рассчитан на модуль внутри `client/src`. Браузерный движок LiveKit использует DOM и может запросить доступ к микрофону при входе. Вызывайте `join` по действию пользователя.

```ts
import { VoiceSession } from "./voice";
import { LiveKitVoiceAccess } from "./adapters/livekit/LiveKitVoiceAccess";
import { LiveKitEngine } from "./features/voice/engine/livekit/LiveKitEngine";

// Implement VolumeStore to remember how loud the user wants to hear each person.
const volumes = { loadVolume: () => 1, saveVolume: () => {} };

const session = new VoiceSession({
  access: new LiveKitVoiceAccess("http://127.0.0.1:3000"),
  createEngine: (events) => new LiveKitEngine(events, volumes),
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
| `join(room, name, { micEnabled, invitation })` | Поле `invitation` в `VoiceSessionJoinOptions` передаётся адаптеру доступа. В `VoiceJoinOptions` движка и состоянии интерфейса звонка его нет. |
| `join(room, name, { micEnabled: false })` | Вход без захвата микрофона. Для начала передачи вызовите `setMicEnabled(true)`. Без опций микрофон включается при входе. |
| `join(room, name, { micEnabled, devices })` | В `AudioRoute` передайте `inputId` и `outputId`. Пустые строки обозначают системные устройства. При выключенном микрофоне выбор входа применяется при первом захвате. |
| `join(room, name, { micEnabled, voiceThresholdDb })` | Включает активацию по уровню сигнала перед первой публикацией. При `micEnabled: false` откладывает захват до явного включения. Если движок не поддерживает активацию, вход завершается ошибкой `activation`. |
| `setVoiceActivation(thresholdDb)` | Применяет новый порог в звонке и возвращает `true` при успехе. Значение `null` снимает обработку, предварительно выключив микрофон. При занятой сессии, отсутствии подключения или ошибке возвращает `false`. |
| `setDevices(devices)` | Меняет устройства в активном звонке. Возвращает `true` при успехе. При ошибке движка возвращает `false` с `error.kind === "devices"`. Во время другой операции или вне звонка возвращает `false`. |
| `setTalking(held)` | Для Push-to-Talk войдите с `micEnabled: false`. Передавайте `true` при нажатии и `false` при отпускании или отмене. Отпускание должно поступать сразу, даже когда запрос микрофона ещё выполняется. |
| `leave()` | Отменяет запрос доступа, закрывает движок и освобождает комнату. Повторный вызов во время закрытия ожидает ту же операцию. |
| `getSnapshot()` | Возвращает текущее состояние. Ссылка сохраняется до следующего изменения. Поля `phase`, `busy`, `call` и `error` доступны только для чтения. |
| `subscribe(listener)` | Уведомляет об изменениях. Возвращает функцию отписки. Отписка сама по себе не закрывает звонок. |
| `setMicEnabled(on)` | Включает или выключает микрофон. Явное включение также восстанавливает входящий звук. |
| `setDeafened(on)` | При отключении звука сначала выключает микрофон. Возврат звука оставляет микрофон выключенным. |
| `setUserVolume(id, value)` | Настраивает громкость участника от 0 до `MAX_VOLUME`, то есть до 2. Значение 1 оставляет исходный звук, большее усиливает его. Запоминает громкость движок или приложение, ядро её не хранит. Идентификатор берётся из `call.members`. |
| `retryPlayback()` | Повторяет запуск воспроизведения после действия пользователя, если `call.playbackBlocked` равно `true`. |
| `clearError()` | Сбрасывает последнюю ошибку. Для локализации используйте `error.kind`. |

При входе с микрофоном ошибка `iceTimeout` означает, что за 20 секунд WebRTC не закончил сбор сетевых адресов и Dadis не смог отправить локальное описание соединения. Если адрес `srflx` или `relay` уже доступен, клиент даёт остальным интерфейсам до 500 мс и продолжает согласование. Подробнее в [протоколе](../shared/protocol/README.md).

Состояния звонка — `disconnected`, `connecting`, `connected`, `reconnecting`, `disconnecting`. Во время переподключения сессия сохраняет сведения о комнате. Состояние микрофона возвращает `isMicEnabled(call)`. Для кнопок микрофона и звука учитывайте `busy` и доступность фазы `connected`.

В режиме «По голосу» поле `call.voiceActive` отражает состояние передачи. При выключенном микрофоне оно равно `false`. В других режимах оно не задано. Для ручного выключения используйте `setMicEnabled(false)`. При переходе между комнатами сохраняйте состояние `isMicEnabled(call)` и выбранный порог. Молчание пользователя не означает, что он выключил микрофон.

Движок с поддержкой активации реализует `setVoiceActivation` и учитывает `voiceThresholdDb` при входе. В клиенте Dadis используется диапазон от −60 до −10 дБ относительно полной шкалы (dBFS), исходное значение −38. При сбое обработки движок отключает передачу и может сообщить об ошибке через `events.onError`. Исходный сигнал передавать в обход порога нельзя.

При переподключении, отключении звука или смене устройства сессия снимает удержание. Если движок не смог прекратить передачу, сессия закрывается. Для нового нажатия дождитесь `connected`, `busy === false` и `call.deafened === false`.

Движок может реализовать методы `setDevices` и `setTalkHeld` независимо. Если движок их не поддерживает, скройте соответствующие элементы в приложении. Выбор клавиши, контроль фокуса и локальная проверка устройств остаются в клиенте. Они не требуют активной сессии для настройки.

## Как заменить часть реализации

Если свой сервер сохраняет протокол `dadis.v1`, оставьте клиент как есть и реализуйте на Rust [MediaServer](../server/core/src/media.rs). Для другого протокола с теми же дорожками WebRTC реализуйте [RtcTransport](../client/src/features/voice/engine/rtc/RtcTransport.ts). Транспорт отвечает за соединение, события состава, получение дорожек, публикацию микрофона и сигнал выключения. Он сообщает об обрыве, закрывает свои входящие дорожки и соединения. Захват микрофона, порог активации, воспроизведение и повторные попытки остаются в [RtcVoiceEngine](../client/src/features/voice/engine/rtc/RtcVoiceEngine.ts).

Для полностью своего движка добавьте запись в `main.tsx` с нужными фабриками и выберите её по имени в `VITE_DADIS_VOICE_BACKEND`. Чтобы заменить основной движок в режиме `auto`, измените выбор внешнего адреса в `voiceBackend.ts`. Компоненты React и `VoiceSession` при этом остаются прежними.

- **Доступ к комнате.** Реализуйте [RoomAccessProvider](../client/src/voice/RoomAccessProvider.ts). Метод `request` получает комнату, имя, сигнал отмены и необязательный четвёртый аргумент `invitation`. Верните нормализованные `room`, `name`, а также адрес и токен. Учитывайте сигнал при запросах. Ядро передаёт реквизиты подключения только движку.
- **Голосовой движок.** Реализуйте [VoiceEngine](../client/src/voice/VoiceEngine.ts). Фабрика должна создавать новый движок после каждого успешного запроса доступа. Учитывайте `options.micEnabled` в `join(url, token, options)` до запроса микрофона. При выключенной опции входящий звук должен работать без местной аудиодорожки. При входе передайте начальное состояние в `onChange` до завершения `join`. Далее публикуйте новые снимки при изменениях. При окончательном обрыве освободите ресурсы и вызовите `onDisconnected`. При вызове `leave` остановите в том числе дорожки, полученные после отмены.
- **Настройки.** Реализуйте [SettingsStore](../client/src/features/settings/SettingsStore.ts) и передайте его в `App`. В Dadis имя и комната сохраняются после успешного входа. Приложение без сохранения настроек может использовать одно ядро.
- **Интерфейс.** В React хук `useVoiceSession` подписывает компонент-владелец и вызывает `leave` при размонтировании. Дочерним компонентам передавайте данные и обработчики. Для другого интерфейса используйте `subscribe` и `getSnapshot` напрямую.

## Правила добавления модулей

Выбирайте зависимости в [main.tsx](../client/src/main.tsx). Новый движок или способ получения доступа реализуйте за существующим интерфейсом. Специфичные для Dadis правила и тексты оставляйте в адаптерах и интерфейсе. При изменении публичного API обновляйте `voice/index.ts`, примеры и тесты.

Команда `npm.cmd --prefix client run lint` проверяет границы импортов. Код ядра может импортировать только собственные модули. Внешние потребители используют публичный индекс. Компоненты и хуки получают реализации извне. Правила находятся в [eslint.config.js](../client/eslint.config.js) и [eslint-layers.js](../client/eslint-layers.js).
