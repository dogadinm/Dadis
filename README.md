# Voice Chat Platforms

Голосовой чат для игр с друзьями. В одном репозитории живут браузерный клиент, Rust API и скрипты установки LiveKit. В локальном режиме Rust также раздаёт файлы клиента.

## Локальный запуск в Windows

Понадобятся Rust с Cargo и PowerShell. Команды выполняйте из корня проекта. Браузер загружает LiveKit SDK с jsDelivr.

При первом запуске подготовьте локальные настройки и скачайте LiveKit.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
if (!(Test-Path .\tools\livekit\livekit-server.exe)) {
    powershell -ExecutionPolicy Bypass -File .\scripts\get-livekit.ps1
}
```

В первом терминале запустите медиасервер.

```powershell
.\tools\livekit\livekit-server.exe --dev
```

Во втором терминале запустите API и веб-клиент.

```powershell
cargo run --locked -p voice-server
```

Откройте [localhost:3000](http://localhost:3000) в двух вкладках. Укажите одну комнату и два разных имени. Для проверки на одном компьютере используйте наушники.

Режим `--dev` и ключи из примера предназначены для локальной разработки. Перед публикацией в интернете потребуется проверка прав доступа к комнатам.

## Структура

| Каталог | Содержимое |
| --- | --- |
| [client/web](client/web/) | Страница, интерфейс, запросы к API и голосовой движок |
| [server](server/) | Rust + Axum, выдача JWT, подключаемая раздача статики |
| [shared](shared/openapi.yaml) | Контракт HTTP API для клиента и сервера |
| [infrastructure/livekit](infrastructure/livekit/) | Установка медиасервера и проверка контрольной суммы |
| [scripts](scripts/) | Команды для разработчика |
| [docs](docs/architecture.md) | Связь между компонентами и режимы запуска |

Cargo использует один `Cargo.lock` в корне рабочего пространства. Настройки `.env`, сборки `target/` и локальные программы `tools/` исключены из Git.

## Проверки

```powershell
cargo fmt --all -- --check
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
```
