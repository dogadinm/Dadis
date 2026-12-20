# Dadis

Голосовой чат для друзей на Windows и в браузере. В v0.2.2 оба клиента используют React, TypeScript и LiveKit. Настольное окно работает на Tauri 2 и WebView2.

Управление звонком вынесено в [голосовой модуль](client/src/voice/index.ts). В [руководстве по интеграции](docs/voice.md) показано, как подключить его к другому приложению и заменить движок или способ получения доступа к комнате.

**Макет интерфейса v0.3** доступен отдельно. Команда `npm.cmd --prefix client run design:build` создаёт автономный файл `target/design/Dadis-v0.3.html`. [Как открыть макет и что проверить](docs/design-v0.3.md).

## Запуск в Windows

Из корня проекта в PowerShell запустите приложение вместе с локальным API и LiveKit.

```powershell
.\scripts\dev.ps1 -Desktop
```

Если PowerShell блокирует скрипт, используйте отдельный процесс.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\dev.ps1 -Desktop
```

Кнопка сворачивания скрывает окно в системном трее и оставляет звонок активным. Если Windows не находит значок трея, приложение сворачивается на панель задач. Щёлкните по значку Dadis, чтобы вернуть окно. Крестик или «Выйти из Dadis» в меню трея закрывают клиент. После закрытия приложения скрипт завершает запущенные им серверы. Для остановки из терминала нажмите **Ctrl+C**.

Для звонка между приложением и браузером оставьте окно открытым и перейдите на [127.0.0.1:3000](http://127.0.0.1:3000). Введите разные имена и одинаковое название комнаты. На одном компьютере используйте наушники.

| Команда | Что произойдёт |
| --- | --- |
| `.\scripts\dev.ps1` | Запустит локальные сервисы и откроет веб-клиент |
| `.\scripts\dev.ps1 -Desktop` | Соберёт Windows-клиент и откроет его вместе с локальными сервисами |
| `.\scripts\dev.ps1 -NoBrowser` | Запустит API, раздачу веб-клиента и LiveKit без открытия окна |
| `.\scripts\dev.ps1 -Check` | Проверит готовность HTTP-сервисов и остановит их |
| `.\scripts\dev.ps1 -TestVoice` | Запустит автоматическую проверку с двумя браузерными клиентами |
| `.\scripts\dev.ps1 -Desktop -TestVoice` | Соберёт Windows-клиент и проверит двусторонний звук между Dadis.exe и браузером |

## Первый запуск на новом компьютере

Нужны Rust с Cargo, инструменты сборки MSVC и Windows SDK, Node.js 24.15+ с npm, PowerShell 5.1 или новее. Для Windows-клиента нужен Microsoft Edge WebView2 Runtime. Если LiveKit не установлен или у вас версия 1.13.11, выполните `.\scripts\get-livekit.ps1`. Скрипт проверяет SHA-256 и устанавливает LiveKit 1.14.1 в `tools/livekit`.

Скрипт запуска проверяет порты, создаёт `.env` из шаблона, если его нет, и устанавливает зависимости клиента при первом запуске. После обновления `client/package-lock.json` выполните `npm.cmd ci --prefix client`. Первая компиляция Tauri может занять несколько минут. В дальнейшем интерфейс и голосовой SDK загружаются из сборки.

По умолчанию используются TCP 3000 для Dadis, TCP 7880 и 7881 и UDP 7882 для LiveKit. Изменить локальный порт Dadis можно через `SERVER_ADDR` в `.env`. Если порт занят, скрипт оставляет работающий процесс в покое.

## Отдельная сборка приложения

```powershell
npm.cmd ci --prefix client
npm.cmd --prefix client run desktop:build
```

Результат — `target/release/Dadis.exe`. Это отдельный клиент без встроенного сервера. Для звонков укажите адрес действующего API в правом верхнем углу экрана входа. На этом же компьютере можно запустить сервисы через `.\scripts\dev.ps1 -NoBrowser`. Настройки хранятся отдельно в приложении и браузере.

Для разработки с быстрой перезагрузкой оставьте сервисы запущенными и в другом терминале выполните `npm.cmd --prefix client run desktop:dev` для Tauri или `npm.cmd --prefix client run dev` для браузера. Каждый режим использует порт 1420. Запускайте их по очереди.

## Проверки

После обновления зависимостей выполните `npm.cmd ci --prefix client`. ESLint проверяет зависимости между модулями и правила React Hooks, Prettier проверяет форматирование, Vitest запускает тесты клиента. Команда сборки включает проверку типов TypeScript.

```powershell
npm.cmd --prefix client run lint
npm.cmd --prefix client run format:check
npm.cmd --prefix client test
npm.cmd --prefix client run build
cargo fmt --all -- --check
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
```

Отдельно запустить тесты голосового ядра в Node.js можно командой `npm.cmd --prefix client run test:voice`. Для форматирования TypeScript и TSX используйте `npm.cmd --prefix client run format`.

Для теста звонка в Chrome завершите запущенные локальные сервисы. Команда `npm.cmd ci` нужна только для установки зависимостей теста.

```powershell
npm.cmd ci --prefix tests/voice
.\scripts\dev.ps1 -TestVoice
.\scripts\dev.ps1 -Desktop -TestVoice
```

Для Edge задайте `$env:DADIS_BROWSER = 'msedge'` перед запуском. Тест использует виртуальные микрофоны и измеряет звук на удалённых WebRTC-дорожках. Результаты проверок настольной версии описаны в [отчёте v0.2](docs/v0.2.md).

## Структура

| Каталог | Назначение |
| --- | --- |
| [client/src/voice](client/src/voice/) | Ядро звонка и публичные интерфейсы на TypeScript |
| [client/src/adapters](client/src/adapters/) | Доступ к комнатам Dadis, локальные настройки и адрес API |
| [client/src/features](client/src/features/) | Интерфейс комнат, настройки, подключение React и движок LiveKit |
| [client/src-tauri](client/src-tauri/) | Rust-оболочка Windows, окно и системный трей |
| [server](server/) | Rust API, выдача JWT, раздача веб-сборки из `client/dist` |
| [shared](shared/openapi.yaml) | Контракт HTTP API |
| [infrastructure/livekit](infrastructure/livekit/) | Установка медиасервера |
| [scripts](scripts/) | Запуск и проверка локальных сервисов |
| [tests/voice](tests/voice/) | Проверки звонка в браузере и приложении Windows |
| [docs](docs/architecture.md) | Архитектура и конфигурация |

**Публичный доступ пока не предусмотрен.** Путь `/api/token` выдаёт токены без проверки членства в комнате. До реализации авторизации используйте сервис в доверенной среде.
