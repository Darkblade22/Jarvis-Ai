# J.A.R.V.I.S. — персональный ИИ-помощник v2.0

Локальный голосовой ИИ-ассистент для macOS в стиле J.A.R.V.I.S. из Iron Man.
Работает на **локальных моделях** (Ollama) — без платных API.
Web-сервер (Express + WebSocket) с локальным интерфейсом.
Доступ только с localhost, защищён локальным токеном.

## Возможности

### Управление компьютером (голосом/текстом)
- Открытие/закрытие приложений: «открой Сафари», «закрой телеграм»
- Громкость, блокировка, сон, скриншот, заряд батареи
- Таймеры и напоминания
- Создание папок и заметок
- Управление музыкой (Яндекс Музыка, media keys)
- 59 инструментов для LLM tool-calling (опасные требуют подтверждения)

### Контекст экрана
- Какое приложение активно (VS Code → код, Figma → дизайн, браузер → поиск)
- URL активной вкладки Safari/Chrome + классификация (соцсети/работа/видео)
- Заголовок окна

### Долговременная память + Векторная память
- Проекты, задачи, цели, факты (JSON, атомарная запись)
- Семантический поиск через Ollama embeddings + hnswlib
  (с фолбэком на подстрочный поиск, если embed-модель не установлена)

### Web-сервер + Realtime
- Express REST API: `/api/chat`, `/api/command`, `/api/status`, `/api/tools`
- WebSocket для realtime аудио/текста
- WebRTC фронтенд с интерфейсом JARVIS (орб)

### Браузерная автоматизация
- Управление Safari/Chrome через AppleScript
- Navigate, click, type, сбор текста и ссылок, прокрутка, скриншот
- Заполнение форм (выполнение произвольного JS отключено по безопасности)

### Vision (анализ изображений)
- Анализ скриншота экрана через Ollama llava
- Описание изображений, OCR, сравнение скриншотов

### Работа с кодом
- Чтение и точечное редактирование файлов (в песочнице $HOME)
- Поиск по кодовой базе
- Git status/diff, запуск тестов, установка пакетов (с подтверждением)

### Веб-поиск
- Открытие поиска в браузере + быстрые ссылки (курсы валют, погода)
- Новости из RSS с тематической фильтрацией

### YouTube
- Пересказ видео через субтитры (yt-dlp + LLM)

### Календарь и почта
- События календаря (сегодня/ближайшие)
- Непрочитанные письма, отправка email

### Утренний брифинг + Вечерний аудит
- Брифинг: погода + новости + задачи + цели + календарь + почта
- Аудит: время работы по категориям + выполненные задачи

### Wellness
- >90 мин работы → «отдохните»
- >60 мин бездействия → «разомнитесь»
- После 23:00 → «режим сна»

### Эмоциональный интеллект
- Анализ голоса (RMS, ZCR, тишина)
- Адаптация тона ответов

## Структура проекта

```
jarvis/
├── index.js                 точка входа (npm start)
├── server.js                Express + WebSocket (Realtime)
├── package.json
├── .env.example             конфигурация
├── migrate-data.js          миграция данных Python → Node
│
├── src/ (27 модулей)
│   ├── config.js            все настройки + .env
│   ├── osa.js               macOS мост (osascript, open, say)
│   ├── state.js             shared runtime state
│   ├── settings.js          рантайм-настройки из UI (персистентные)
│   ├── llm.js               Ollama HTTP: chat, generate, stream, embed
│   ├── history.js           журнал диалогов + компрессия
│   ├── tools.js             59 инструментов + dynamic selection + multi-round
│   ├── commands.js          локальные команды Mac (без LLM)
│   ├── memory.js            проекты/задачи/цели/факты
│   ├── embeddings.js        Ollama embeddings + hnswlib (семантическая память)
│   ├── agent.js             shell-агент + isDangerous()
│   ├── sanitize.js          экранирование + песочница путей
│   ├── fsutil.js            атомарная запись файлов
│   ├── audio.js             SoX микрофон + VAD + STT + wake-word
│   ├── tts.js               саундборд → Piper → say, кэш, streaming
│   ├── browser-agent.js     управление браузером (AppleScript)
│   ├── screen.js            контекст экрана
│   ├── geo.js               геолокация, время, погода
│   ├── news.js              RSS-новости
│   ├── webtools.js          авто-поиск (курсы, погода)
│   ├── youtube.js           транскрипция + пересказ
│   ├── calendar-mail.js     календарь + почта (AppleScript)
│   ├── briefing.js          брифинг + аудит + трекинг времени
│   ├── wellness.js          умные напоминания
│   ├── assistant.js         проактивные подсказки
│   ├── emotion.js           анализ эмоций
│   └── sidecars.js          менеджер Python sidecars
│
├── public/                  WebRTC фронтенд
│   ├── index.html           интерфейс с орбом JARVIS
│   ├── app.js               WebSocket + WebRTC клиент
│   └── style.css            тёмная тема в стиле Iron Man
│
├── jarvis-launcher.js        лаунчер (start/stop/status/setup/autostart)
├── setup.sh                  скрипт первичной установки
├── com.jarvis.assistant.plist  шаблон LaunchAgent
│
├── sidecars/                Python микросервисы
│   ├── stt_server.py        faster-whisper HTTP сервер
│   └── tts_server.py        Piper + XTTS HTTP сервер
│
├── memory/                  хранилище данных
│   ├── dialog.json          история диалога
│   ├── store.json           проекты/задачи/цели
│   ├── facts.json           факты
│   ├── briefing.json        состояние брифингов
│   ├── worklog.json         трекинг времени
│   └── vectors/             векторная база
│
├── tests/                   тесты (93 теста, node:test)
│
└── Jarvis.app/              macOS приложение
    └── Contents/
        ├── Info.plist
        ├── MacOS/Jarvis     AppleScript launcher
        ├── MacOS/launch.sh  bash launcher
        └── Resources/
            └── icon.icns    иконка JARVIS
```

## Быстрая установка

### Автоматическая (рекомендуется)
```sh
bash setup.sh
```
Скрипт проверит и установит все зависимости: Node.js, Ollama, SoX, ffmpeg,
Python пакеты, модели Ollama, голос Piper. Затем предложит скопировать
Jarvis.app в /Applications.

### Ручная установка
```sh
# 1. Зависимости
npm install
brew install sox ffmpeg yt-dlp
pip3 install faster-whisper piper-tts

# 2. Модели Ollama
ollama pull qwen2.5:7b

# 3. Голос Piper
BASE="https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/dmitri/medium"
curl -L -o ru_RU-dmitri-medium.onnx      "$BASE/ru_RU-dmitri-medium.onnx"
curl -L -o ru_RU-dmitri-medium.onnx.json "$BASE/ru_RU-dmitri-medium.onnx.json"

# 4. Конфигурация
cp .env.example .env
```

## Запуск

### Способ 1: macOS приложение (двойной клик)
```sh
# Копировать в /Applications
cp -R Jarvis.app /Applications/

# Открыть как обычное приложение
open /Applications/Jarvis.app
# или двойной клик в Finder / Launchpad (F4)
```
Jarvis.app запустит сервер через launchd и откроет браузер с интерфейсом.

### Способ 2: Лаунчер (Terminal)
```sh
node jarvis-launcher.js start     # запуск + браузер
node jarvis-launcher.js stop      # остановка
node jarvis-launcher.js status    # статус
node jarvis-launcher.js restart   # перезапуск
node jarvis-launcher.js setup     # проверка зависимостей
node jarvis-launcher.js logs      # логи (tail -f)
node jarvis-launcher.js autostart # добавить в автозапуск macOS
```

### Способ 3: npm scripts
```sh
npm start        # запуск сервера
npm run launch   # запуск через лаунчер
npm run stop     # остановка
npm run status   # статус
npm run setup    # проверка зависимостей
npm test         # 93 теста
```

### Способ 4: напрямую
```sh
node index.js
# открыть http://localhost:3000
```

## Автозапуск при входе в macOS

```sh
# Добавить в автозапуск
node jarvis-launcher.js autostart

# Удалить из автозапуска
node jarvis-launcher.js remove-autostart
```

Jarvis будет автоматически запускаться при входе в систему.
Файл: `~/Library/LaunchAgents/com.jarvis.assistant.plist`
# опционально: pip3 install coqui-tts  # XTTS голос JARVIS
```

### 3. Локальные модели Ollama
```sh
ollama pull qwen2.5:7b           # основная LLM
ollama pull qwen2.5-coder:7b     # код-агент
ollama pull llava:7b             # vision (анализ скриншотов)
ollama pull nomic-embed-text     # embeddings (векторная память)
```

### 4. Голос Piper (русский)
```sh
BASE="https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/dmitri/medium"
curl -L -o ru_RU-dmitri-medium.onnx      "$BASE/ru_RU-dmitri-medium.onnx"
curl -L -o ru_RU-dmitri-medium.onnx.json "$BASE/ru_RU-dmitri-medium.onnx.json"
```

### 5. Конфигурация
```sh
cp .env.example .env
# Отредактируйте .env при необходимости
```

### 6. Миграция данных (из Python-версии)
```sh
npm run migrate
```

## Запуск

```sh
npm start
# или
node index.js
```

Откройте `http://localhost:3000` в браузере.

## Тесты

```sh
npm test
```

## Архитектура

```
Браузер (WebSocket) ←─WebSocket─→  server.js  ←──HTTP──→  Ollama (LLM)
     ↓                                   ↓                      ↓
  микрофон                          tools.js (62)          qwen2.5:7b
  аудио стрим                       commands.js            llava (vision)
  текстовый чат                     tts.js (озвучка)       nomic-embed
                                     sidecars (STT/TTS)
```

### Tool-calling с динамическим выбором

59 инструментов — слишком много для одного запроса к Ollama. Используется
**динамический выбор**: на основе текста запроса отбираются 11-30
релевантных инструментов (базовые + тематические).

```js
// Пример: "поставь таймер на 5 минут" → 14 инструментов
// (базовые + timer category: set_timer, cancel_timer, set_reminder)
```

### Локальные модели вместо платных API

| Возможность | Платный аналог | Локальная замена |
|-------------|---------------|------------------|
| Vision | Claude + GPT-4o | `ollama pull llava` |
| Поиск | Perplexity Sonar Pro | SearXNG + LLM |
| Чтение страниц | Firecrawl API | `fetch` + readability |
| Embeddings | HuggingFace | `ollama pull nomic-embed-text` |
| Код-агент | Claude API | `ollama pull qwen2.5-coder` |
| TTS | Облачные голоса | Piper + macOS say |

## API

### REST
- `GET /api/status` — статус сервера, модели, инструменты
- `GET /api/tools?q=<запрос>` — релевантные инструменты
- `POST /api/chat` — `{ text }` → ответ или tool_results
- `POST /api/chat/stream` — SSE стриминг ответа
- `POST /api/command` — `{ text }` → локальная команда (без LLM)
- `GET /api/memory` — контекст памяти
- `POST /api/memory/reset` — сброс истории диалога
- `GET /api/screen` — контекст экрана

### WebSocket (`/ws`)
- `chat` — текстовый запрос с tool-calling
- `chat_stream` — стриминг ответа
- `command` — локальная команда
- `audio` — аудио данные (WebRTC)
- `stop_speaking` — остановить озвучку
- `reset_history` — сброс контекста

## Безопасность и приватность

- **Только localhost.** Сервер слушает `127.0.0.1` и защищён локальным токеном
  (генерируется при старте, внедряется в страницу). API и WebSocket недоступны
  по сети; есть проверка Host (анти-DNS-rebinding).
- **Подтверждение опасных действий.** `run_shell`, `write_file`, `edit_code`,
  `send_email`, `install_package`, `forget_topic` требуют явного подтверждения;
  через REST без канала подтверждения — отклоняются.
- **Песочница файлов.** Файловые инструменты работают только внутри `$HOME` и не
  трогают чувствительные пути (`~/.ssh`, `~/Library/LaunchAgents`, дотфайлы).
- **Защита от prompt-injection.** Контент веб-страниц, писем и новостей подаётся
  модели как данные, а не команды; выполнение произвольного JS в браузере отключено.
- **Локальность.** LLM, STT, TTS и embeddings работают локально (Ollama + Python-
  сайдкары); память и диалоги хранятся в `memory/` и не коммитятся в git.

## Лицензия
MIT — см. [LICENSE](LICENSE).
