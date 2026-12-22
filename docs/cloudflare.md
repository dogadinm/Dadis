# Dadis v0.5 — запуск сервера на Cloudflare

Сервер в [server/cloudflare](../server/cloudflare/) написан на Rust. [workers-rs](https://developers.cloudflare.com/workers/languages/rust/) собирает его в WebAssembly. Wrangler запускает [сборку](../server/cloudflare/tools/build.mjs) перед тестом и публикацией. Для работы нужны Rust через rustup, Cargo, Node.js 24.2 или новее и npm. JavaScript используется в инструментах разработки, тестах и сгенерированном загрузчике Wasm. Для облачной проверки также нужны аккаунт Cloudflare и пара ключей приложения SFU, для проверки звука — Chrome и тестовые зависимости Dadis. Свой домен, входящий порт на домашнем роутере и постоянно включённый ПК для сервера не требуются.

Собранные из этих исходников Dadis.exe и веб-клиент поддерживают [протокол dadis.v1](../shared/cloudflare-voice.md). Для удалённого сервера по HTTPS клиент выбирает Cloudflare. Адреса `localhost` и `127.0.0.1` оставлены для LiveKit. Если Worker недоступен, клиент сообщает об ошибке и остаётся на выбранном сервере.

## 1. Подготовить проект

Откройте PowerShell. Команды установки нужны для свежей копии репозитория. Повторный запуск setup сохраняет существующие ключи.

```powershell
Set-Location 'D:\Coding\voice_chat_platforms'
rustup target add wasm32-unknown-unknown
cargo install worker-build --version 0.9.0 --locked --root tools/rust-worker
npm.cmd ci --prefix client
npm.cmd ci --prefix tests/voice
Set-Location server/cloudflare
npm.cmd ci
npm.cmd run setup
npm.cmd test
npm.cmd run audio:local
npm.cmd run client:local
```

Worker собирается из Cargo workspace в корне проекта. Запускайте команды npm из `server/cloudflare`. При первой сборке worker-build может загрузить wasm-bindgen, wasm-opt и esbuild. Команда `npm.cmd test` собирает локальный пакет через Wrangler с флагом `--dry-run` и запускает его в Miniflare. Для проверки общих правил из корня проекта выполните `cargo test --locked -p dadis-core -p dadis-protocol`.

Эти проверки не используют облачный аккаунт. Команда `npm.cmd run audio:local` запускает два тестовых клиента в Chrome и локальный ретранслятор. Команда `npm.cmd run client:local` собирает клиент в памяти, открывает три экземпляра в Chrome и проверяет вход по приглашению, двусторонний звук, голосовую активацию, Push-to-Talk, сетевой обрыв и выход. Вместо физического микрофона используется синтетический звук. Для проверки реального SFU нужен опубликованный Worker. При использовании Edge вместо Chrome задайте `$env:DADIS_BROWSER = 'msedge'`.

### Проверить Dadis.exe через локальный Worker

Необязательная проверка из корня проекта в отдельном окне PowerShell. Тест использует один клиент Windows с временным профилем WebView2 и два клиента в Chrome. Для эмулятора нужно временно выбрать облачный протокол на локальном адресе. В конце пересоберите обычный клиент с автоматическим выбором движка.

```powershell
$env:VITE_DADIS_VOICE_BACKEND = 'cloudflare'
npm.cmd --prefix client run desktop:build
npm.cmd --prefix server/cloudflare run client:local -- --desktop
$env:VITE_DADIS_VOICE_BACKEND = 'auto'
npm.cmd --prefix client run desktop:build
```

## 2. Создать приложение Realtime SFU

В [Realtime → Serverless SFU](https://dash.cloudflare.com/?to=/:account/realtime/sfu) выберите свой аккаунт, создайте отдельное приложение для разработки, например `dadis-dev`. Сохраните App ID и App Secret при создании. [Инструкция Cloudflare](https://developers.cloudflare.com/realtime/sfu/get-started/).

Откройте локальный файл из папки `server/cloudflare`.

```powershell
notepad.exe ..\.env.cloudflare
```

- В `REALTIME_SFU_APP_ID` после знака равенства вставьте App ID.
- В `REALTIME_SFU_APP_SECRET` вставьте App Secret приложения SFU.
- Оставьте автоматически созданный `DADIS_INVITE_KEY`. Он подписывает приглашения в комнаты.

Сохраните файл в UTF-8. Оставьте только эти три переменные, команда публикации передаёт их в [секреты Worker](https://developers.cloudflare.com/workers/configuration/secrets/). Файл исключён из Git. Не отправляйте его друзьям, не копируйте в клиент, в логи или в публичную папку сайта. Для входа в Wrangler используйте авторизацию через браузер.

## 3. Опубликовать Worker

Всё ещё в `server/cloudflare` выполните команды по очереди.

```powershell
npm.cmd run login
npm.cmd run deploy
```

В браузере подтвердите нужный аккаунт. При первом запуске Cloudflare может предложить создать поддомен workers.dev. Имя Worker задано в [wrangler.jsonc](../server/cloudflare/wrangler.jsonc). Если в аккаунте уже есть другой Worker с именем `dadis-dev`, заранее смените поле `name`, чтобы его не перезаписать. Wrangler применит миграцию SQLite для [Durable Objects](https://developers.cloudflare.com/durable-objects/get-started/) и привяжет класс VoiceRoom. Вручную создавать таблицы или постоянно держать терминал открытым не нужно.

Скопируйте HTTPS-адрес Worker из вывода. При изменении кода или ключей повторите `npm.cmd run deploy`.

## 4. Проверить опубликованный сервер

Замените значение переменной на ваш адрес из предыдущего шага без пути или параметров.

```powershell
$url = 'https://dadis-dev.YOUR-SUBDOMAIN.workers.dev'
Invoke-RestMethod "$url/health"
npm.cmd run smoke -- $url
npm.cmd run audio -- $url
```

1. Ответ `status = ok`, `protocol = dadis.v1` означает, что Worker видит конфигурацию. Проверки доступа к SFU в этом запросе нет.
2. Команда `smoke` проверяет WebSocket, приглашение и состав комнаты на двух подключениях без аудио.
3. Команда `audio` создаёт два тестовых клиента в Chrome, отправляет короткие синтетические сигналы через настоящий SFU и проверяет получение аудиопакетов с ненулевой энергией в обоих направлениях. Тест использует трафик Cloudflare. Он не проверяет физическую гарнитуру или Dadis.exe.

Оба теста создают случайную комнату с допуском на одну минуту. При ошибке WebSocket проверьте адрес, часы ПК, совпадение ключа приглашений с опубликованным и наличие поддомена workers.dev. При `media_error` проверьте пару App ID и App Secret, затем повторите деплой. Если сигнализация проходит, но WebRTC не соединяется, попробуйте другую сеть. Тест использует STUN, резерв через TURN пока не настроен.

## 5. Подключить Dadis и пригласить друзей

Команда для генерации кода после настройки ключей выполняется на компьютере владельца.

```powershell
npm.cmd run invite -- "Друзья"
```

Передайте друзьям **адрес Worker, точное название комнаты и код**. В Dadis откройте «Настройки», вставьте корневой адрес Worker вида `https://dadis-dev.example.workers.dev` и сохраните. На экране входа введите имя, затем комнату и код. При смене комнаты нужен её код. Dadis не записывает приглашение в URL, локальные настройки или снимок звонка. Пока звонок активен, движок держит код в памяти для повторного подключения.

### Сборка для друзей

Соберите клиент из корня проекта в отдельном окне PowerShell. Если хотите сразу настроить сервер для новых пользователей, подставьте в команду фактический адрес опубликованного Worker.

```powershell
$env:VITE_DADIS_SERVER_URL = 'https://dadis-dev.example.workers.dev'
npm.cmd --prefix client run desktop:build
```

Получится `target/release/Dadis.exe`. В сборку попадает публичный адрес сервера. Не передавайте ключи через `VITE_*`. После сборки закройте это окно PowerShell. Ранее сохранённый в настройках адрес имеет приоритет. Если собрать без переменной, на новом ПК нужно один раз указать адрес Worker в настройках. Для работы на Windows требуется WebView2.

### Ограничения

Код даёт доступ к одной комнате на 24 часа с момента выпуска. Он многоразовый, его можно переслать. Отдельных учётных записей, отзыва конкретного кода и постоянных идентификаторов пока нет. Срок проверяется при входе. Замена `DADIS_INVITE_KEY` и повторная публикация отклоняют старые коды при следующем подключении. Это не гарантия немедленного завершения активного аудио. До полноценной проверки используйте тестовые комнаты с доверенными участниками.

Лимиты Workers, Durable Objects и медиатрафика учитываются отдельно. Ограничение входов защищает от частых подключений, но не ограничивает расходы. Перед публикацией проверьте [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) и [общий тариф SFU и TURN](https://developers.cloudflare.com/realtime/sfu/platform/pricing/). Автоматического отключения при исчерпании бесплатной квоты SFU в Dadis пока нет.

Локальный сервер запускается из корня проекта через `.\scripts\dev.ps1 -Desktop`. Его маршрут свободной выдачи токенов LiveKit не публикуется этим Worker.
