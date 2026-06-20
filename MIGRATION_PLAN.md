# План миграции J.A.R.V.I.S.: Python → Node.js

## Сводка

Полная перезапись голосового ИИ-ассистента с Python на Node.js.
Локальные модели (Ollama) вместо платных API. Web-сервер с Realtime
вместо CLI. Playwright вместо AppleScript для браузера.

---

## Текущая архитектура (Python)

```
jarvis_voice.py              точка входа
jarvis/
  config.py        249 строк  все настройки
  macos_utils.py    47 строк  AppleScript мост (osa, osa_multi, notify)
  stt.py           155 строк  Whisper STT + wake-word (faster-whisper)
  tts.py           449 строк  soundboard → XTTS → Piper → say
  llm.py           236 строк  Ollama чат + стриминг + память диалога
  commands.py      793 строк  локальные команды Mac (30+ @command)
  tools.py         801 строк  tool-calling: 35 инструментов + multi-round
  agent.py          93 строк  shell-агент + проверка опасных команд
  geo.py            89 строк  геолокация, часовой пояс, погода (wttr.in)
  news.py          115 строк  RSS-новости (Хабр, VC.ru, 3DNews)
  webtools.py       71 строк  авто-поиск (курсы, погода, Quick Links)
  screen.py        206 строк  контекст экрана (AppleScript polling)
  memory_store.py  235 строк  проекты/задачи/цели/факты (JSON)
  briefing.py      279 строк  утренний брифинг + вечерний аудит
  wellness.py      133 строк  умные напоминания (работа/отдых/сон)
  assistant.py      84 строк  проактивные подсказки (коуч)
  emotion.py        84 строк  эмоциональный интеллект (RMS, ZCR)
  ptt.py            88 строк  push-to-talk (Quartz event tap)
  browser_agent.py 169 строк  браузерный агент (AppleScript + JS)
  youtube.py       159 строк  транскрипция + пересказ (yt-dlp)
  calendar_mail.py 256 строк  календарь + почта (AppleScript)
  weather_helper.py  8 строк  прокси погоды (anti-circular)
  state.py           7 строк  shared state (suppress_followup)
  main.py          253 строк  главный цикл
tests/             1019 строк  19 файлов, ~127 тестов
```

**Итого:** ~6,131 строк Python + 1,019 строк тестов

---

## Целевая архитектура (Node.js)

```
jarvis/
├── index.js                 точка входа (npm start)
├── server.js                Express + WebSocket (Realtime)
├── config.js                все настройки + .env
├── osa.js                   macOS мост (osascript, open, say, pmset)
├── state.js                 shared runtime state
│
├── llm.js                   Ollama HTTP клиент (чат, генерация, стриминг)
├── history.js               журнал диалогов (память + компрессия)
├── tools.js                 62 инструмента (tool-calling, multi-round)
├── commands.js              локальные команды Mac (без LLM)
├── memory.js                долговременная память (факты/проекты/задачи/цели)
├── embeddings.js            векторная память (Ollama embeddings + HNSW)
│
├── audio.js                 SoX микрофон + VAD + STT (whisper)
├── tts.js                   Piper + say + саундборд (13 голосов)
│
├── browser.js               Playwright CDP (замена AppleScript)
├── screen.js                контекст экрана (активное приложение, URL)
├── vision.js                анализ скриншотов (Ollama llava / qwen-vl)
├── code-agent.js            AI-разработчик (чтение/запись/поиск кода)
├── autopilot.js             режим автопилота (автономные задачи)
├── agents.js                Cursor-подобные агенты (файловые операции)
│
├── geo.js                   геолокация, время, погода
├── news.js                  RSS-новости
├── perplexity.js            веб-поиск + суммаризация (локальная альтернатива)
├── firecrawl.js             чтение веб-страниц (fetch + readability)
├── youtube.js               транскрипция + пересказ (yt-dlp)
├── calendar-mail.js         календарь + почта (AppleScript)
├── briefing.js              утренний брифинг + вечерний аудит
├── wellness.js              умные напоминания
├── assistant.js             проактивные подсказки
├── emotion.js               анализ эмоций (DSP через sidecar)
│
├── public/                  WebRTC фронтенд (HTML/JS/CSS)
│   ├── index.html
│   ├── app.js
│   └── style.css
│
├── memory/                  хранилище данных
│   ├── facts.json           живые воспоминания
│   ├── dialog.json          история диалога
│   ├── store.json           проекты/задачи/цели
│   ├── briefing.json        состояние брифингов
│   ├── worklog.json         трекинг времени
│   └── vectors/             векторная база (HNSW индекс)
│
├── sidecars/                Python микросервисы (для Python-only библиотек)
│   ├── stt_server.py        faster-whisper HTTP сервер
│   └── tts_server.py        XTTS/Piper HTTP сервер
│
├── Jarvis.app/              macOS приложение (обёртка)
│   └── Contents/
│       ├── Info.plist
│       └── MacOS/
│           └── launch.sh    запуск node index.js
│
├── package.json
├── .env.example
└── tests/                   тесты (node:test или vitest)
```

---

## Адаптация под локальные модели

| Модуль       | Предложено (платное)      | Локальная альтернатива                          |
|--------------|---------------------------|-------------------------------------------------|
| vision.js    | Claude + GPT-4o vision    | `ollama pull llava` или `qwen2.5-vl`            |
| perplexity.js| Sonar Pro API             | SearXNG (self-hosted) + LLM суммаризация        |
| firecrawl.js | Firecrawl API             | `fetch` + `@mozilla/readability` + `turndown`   |
| embeddings.js| HuggingFace vectors       | `ollama pull nomic-embed-text` + `hnswlib-node` |
| code-agent   | Claude API                | `ollama pull qwen2.5-coder` (локальная модель)  |
| tts.js       | 13 голосов (облачные)     | Piper (несколько голосов) + macOS `say` (Milena, etc.) |

### Локальные модели Ollama

```sh
ollama pull qwen3.5:9b          # основная LLM (уже используется)
ollama pull qwen2.5-coder:7b    # код-агент
ollama pull llava:7b            # vision (анализ скриншотов)
ollama pull nomic-embed-text    # embeddings (векторная память)
```

---

## Зависимости Node.js

### Основные
```json
{
  "express": "^4.18",         // HTTP сервер
  "ws": "^8.16",              // WebSocket для realtime
  "dotenv": "^16.3",          // конфиг из .env
  "playwright": "^1.40",      // браузерная автоматизация (CDP)
  "rss-parser": "^3.13",      // RSS новости
  "@mozilla/readability": "^0.5", // чтение веб-страниц
  "turndown": "^7.1",         // HTML → Markdown
  "hnswlib-node": "^3.0",     // векторная база (embeddings)
  "winston": "^3.11",         // логирование
}
```

### macOS / системные
```sh
# Уже установлены на macOS:
osascript    # AppleScript
open         # запуск приложений
say          # TTS (системный)
afplay       # воспроизведение audio
pmset        # батарея
screencapture # скриншоты
ioreg        # idle time
yt-dlp       # YouTube субтитры

# Нужно установить:
sox          # запись микрофона (brew install sox)
ffmpeg       # обработка аудио (brew install ffmpeg)
```

### Python sidecars (сохраняем для Python-only библиотек)
```sh
pip3 install faster-whisper   # STT (C++ backend, нет аналога в Node)
pip3 install piper-tts        # TTS (Piper, уже работает как subprocess)
pip3 install coqui-tts        # TTS (XTTS voice cloning, Python-only)
```

---

## План инструментов: 35 существующих + 27 новых = 62

### Существующие (переносятся из tools.py) — 35
| #  | Инструмент               | Модуль-источник     |
|----|--------------------------|---------------------|
| 1  | open_app                 | commands.py         |
| 2  | web_search               | commands.py         |
| 3  | get_news                 | news.py             |
| 4  | smart_web_search         | webtools.py         |
| 5  | set_timer                | commands.py         |
| 6  | cancel_timer             | commands.py         |
| 7  | set_reminder             | commands.py         |
| 8  | get_weather              | geo.py              |
| 9  | set_volume               | commands.py         |
| 10 | change_volume            | commands.py         |
| 11 | mute                     | commands.py         |
| 12 | lock_screen              | commands.py         |
| 13 | sleep                    | commands.py         |
| 14 | screenshot               | commands.py         |
| 15 | get_battery              | commands.py         |
| 16 | play_song                | commands.py         |
| 17 | media_control            | commands.py         |
| 18 | get_time                 | geo.py              |
| 19 | get_date                 | geo.py              |
| 20 | run_shell                | agent.py            |
| 21 | minimize_window          | commands.py         |
| 22 | list_dir                 | commands.py         |
| 23 | read_file                | commands.py         |
| 24 | write_file               | commands.py         |
| 25 | remember_fact            | memory_store.py     |
| 26 | add_project              | memory_store.py     |
| 27 | add_task                 | memory_store.py     |
| 28 | complete_task            | memory_store.py     |
| 29 | add_goal                 | memory_store.py     |
| 30 | get_calendar_events      | calendar_mail.py    |
| 31 | get_mail                 | calendar_mail.py    |
| 32 | summarize_youtube        | youtube.py          |
| 33 | collect_web_data         | browser_agent.py    |
| 34 | get_screen_context       | screen.py           |
| 35 | create_calendar_event    | calendar_mail.py    |

### Новые инструменты — 27

**browser.js (Playwright CDP) — 10:**
| #  | Инструмент               | Действие                                   |
|----|--------------------------|--------------------------------------------|
| 36 | browser_navigate         | открыть URL в браузере                     |
| 37 | browser_click            | кликнуть по элементу (CSS selector)        |
| 38 | browser_type             | ввести текст в поле                        |
| 39 | browser_screenshot       | скриншот страницы                          |
| 40 | browser_get_text         | извлечь текст страницы                     |
| 41 | browser_get_links        | собрать все ссылки                         |
| 42 | browser_scroll           | прокрутить страницу (up/down)              |
| 43 | browser_wait_for         | ждать появления элемента                   |
| 44 | browser_fill_form        | заполнить форму (множество полей)          |
| 45 | browser_evaluate         | выполнить JS на странице                   |

**vision.js — 4:**
| #  | Инструмент               | Действие                                   |
|----|--------------------------|--------------------------------------------|
| 46 | analyze_screenshot       | анализ скриншота экрана (Ollama llava)     |
| 47 | describe_image           | описание изображения из файла              |
| 48 | ocr_text                 | распознавание текста на изображении        |
| 49 | compare_screens          | сравнить два скриншота                     |

**code-agent.js — 7:**
| #  | Инструмент               | Действие                                   |
|----|--------------------------|--------------------------------------------|
| 50 | read_code                | прочитать код с подсветкой синтаксиса      |
| 51 | edit_code                | редактировать код (найти и заменить)       |
| 52 | search_codebase          | поиск по кодовой базе (regex/семантика)    |
| 53 | run_tests                | запустить тестовый набор                    |
| 54 | git_status               | статус git репозитория                     |
| 55 | git_diff                 | показать изменения git                     |
| 56 | install_package          | установить npm пакет                       |

**memory.js (enhanced) — 3:**
| #  | Инструмент               | Действие                                   |
|----|--------------------------|--------------------------------------------|
| 57 | search_memory            | семантический поиск по памяти (embeddings)  |
| 58 | get_memory_summary       | сводка всей памяти пользователя            |
| 59 | forget_topic             | забыть всё по теме                         |

**autopilot.js — 2:**
| #  | Инструмент               | Действие                                   |
|----|--------------------------|--------------------------------------------|
| 60 | start_autopilot          | запустить автономный режим (цикл задач)    |
| 61 | get_autopilot_status     | статус автопилота                          |

**calendar-mail.js (new) — 1:**
| #  | Инструмент               | Действие                                   |
|----|--------------------------|--------------------------------------------|
| 62 | send_email               | написать и отправить письмо                |

---

## План по фазам

### Фаза 1: Каркас проекта (foundation)
**Файлы:** `package.json`, `config.js`, `osa.js`, `state.js`, `llm.js`, `history.js`, `.env.example`

| Файл         | Из Python            | Что делает                                    |
|--------------|----------------------|-----------------------------------------------|
| package.json | —                    | зависимости, scripts (start, test, dev)       |
| config.js    | config.py (249)      | все настройки, загрузка .env, экспорт констант |
| osa.js       | macos_utils.py (47)  | osa(), osa_multi(), notify() через child_process |
| state.js     | state.py (7)         | shared state (suppressFollowup и др.)         |
| llm.js       | llm.py (236)         | Ollama HTTP: ask(), askStream(), generate()   |
| history.js   | llm.py (part)        | диалоговая память: load/save/reset/compress   |

**Ключевые решения:**
- `config.js` читает `.env` через `dotenv`, fallback на дефолты
- `osa.js` использует `child_process.execFile('osascript', ['-e', script])`
- `llm.js` использует встроенный `fetch` (Node 18+) для HTTP запросов к Ollama
- `history.js` сохраняет в `memory/dialog.json`

**Проверка:** Ollama отвечает, `llm.ask("привет")` возвращает ответ

---

### Фаза 2: Tool-calling система
**Файлы:** `tools.js`, `commands.js`, `memory.js`, `agent.js`

| Файл        | Из Python              | Что делает                                      |
|-------------|------------------------|--------------------------------------------------|
| tools.js    | tools.py (801)         | 62 инструмента: схемы + исполнители + multi-round |
| commands.js | commands.py (793)      | локальные команды Mac (без LLM): volume, apps, timer, etc. |
| memory.js   | memory_store.py (235)  | проекты/задачи/цели/факты + search_memory        |
| agent.js    | agent.py (93)          | shell-агент + isDangerous() + подтверждение       |

**Ключевые решения:**
- `tools.js` экспортирует `TOOLS` (массив JSON-схем), `EXECUTORS` (Map), `execute()`, `askWithTools()`
- `askWithTools()` — async multi-round loop: POST `/api/chat` с `tools`, исполнение, feed-back
- `commands.js` — registry pattern: `command()` декоратор → массив handlers
- `memory.js` — JSON CRUD в `memory/store.json` + `memory/facts.json`
- AppleScript вызовы через `osa.js` из Фазы 1

**Проверка:** `askWithTools("открой Сафари")` → LLM вызывает `open_app` → Safari открывается

---

### Фаза 3: Web/Realtime сервер
**Файлы:** `server.js`, `public/index.html`, `public/app.js`, `public/style.css`

| Файл         | Назначение                                           |
|--------------|------------------------------------------------------|
| server.js    | Express HTTP + WebSocket (ws) для realtime           |
| public/      | WebRTC фронтенд: захват микрофона, стриминг аудио     |

**Архитектура сервера:**
```
Браузер (WebRTC)  ←──WebSocket──→  server.js  ←──HTTP──→  Ollama
     ↓                                   ↓
  микрофон                          tools.js
  аудио стрим                       commands.js
  текстовый чат                     tts.js (аудио обратно)
```

**WebSocket события:**
- `client → server`: `audio_chunk` (WebRTC), `text_command`, `stop_speaking`
- `server → client`: `transcript`, `response_text`, `audio_response`, `tool_executed`

**Ключевые решения:**
- Express раздаёт статику из `public/`
- WebSocket для realtime аудио/текста
- WebRTC getUserMedia для захвата микрофона в браузере
- Альтернативно: server-side SoX для захвата микрофона (без браузера)

**Проверка:** Открыть `http://localhost:3000`, сказать команду, получить ответ

---

### Фаза 4: Голосовой пайплайн
**Файлы:** `audio.js`, `tts.js`, `sidecars/stt_server.py`, `sidecars/tts_server.py`

| Файл               | Из Python         | Что делает                                    |
|--------------------|-------------------|-----------------------------------------------|
| audio.js           | stt.py (155)      | SoX запись микрофона + VAD + отправка в STT   |
| tts.js             | tts.py (449)      | саундборд → Piper → say, кэш по md5           |
| sidecars/stt_server.py | stt.py        | faster-whisper HTTP сервер (POST audio → text)|
| sidecars/tts_server.py | tts.py (XTTS) | Coqui XTTS HTTP сервер (POST text → audio)    |

**STT пайплайн:**
```
audio.js:
  sox rec → wav (16kHz mono) → POST to stt_server.py → текст
  + VAD (RMS threshold) для определения конца фразы
  + wake-word detection (строки + regex)
```

**TTS пайплайн:**
```
tts.js:
  1. саундборд (точное совпадение → готовый .wav клип)
  2. Piper (POST to tts_server.py или python3 -m piper subprocess)
  3. macOS say (fallback, мгновенный)
  + кэш по md5 в .tts_cache/
  + streaming: синтез N+1 пока играет N
  + stop_speaking() через kill процесса afplay
```

**Ключевые решения:**
- SoX (`rec`) для записи микрофона вместо `sounddevice` — работает из Node через child_process
- STT sidecar: простейший Flask/FastAPI сервер, загружает Whisper один раз, принимает wav
- TTS sidecar: загружает XTTS один раз, принимает текст, отдаёт wav
- Sidecars запускаются автоматически из `server.js` (child_process fork)
- 13 голосов: несколько Piper моделей + macOS say voices (Milena, Yuna, etc.)

**Проверка:** Голосовая команда → транскрипция → ответ → озвучка

---

### Фаза 5: Новые возможности
**Файлы:** `browser.js`, `vision.js`, `code-agent.js`, `autopilot.js`, `agents.js`, `embeddings.js`, `perplexity.js`, `firecrawl.js`

| Файл          | Из Python              | Что делает                                    |
|---------------|------------------------|-----------------------------------------------|
| browser.js    | browser_agent.py (169) | Playwright CDP: navigate, click, type, scrape |
| vision.js     | новый                  | Ollama llava: анализ скриншотов, OCR           |
| code-agent.js | agent.py + новый       | AI-разработчик: чтение/редактирование кода     |
| autopilot.js  | новый                  | автономный режим: цикл задача→исполнение→проверка |
| agents.js     | новый                  | Cursor-подобные агенты: файловые операции       |
| embeddings.js | новый                  | Ollama nomic-embed-text + hnswlib-node          |
| perplexity.js | webtools.py + новый    | веб-поиск + LLM суммаризация (локальная)        |
| firecrawl.js  | новый                  | fetch + readability + turndown → markdown       |

**browser.js (Playwright CDP):**
```js
// Заменяет AppleScript + JS injection на полноценный CDP
const browser = await chromium.connectOverCDP('http://localhost:9222');
// или launch headless для фоновых задач
await page.goto(url);
await page.click(selector);
await page.fill(selector, text);
const text = await page.innerText('body');
```

**vision.js (Ollama llava):**
```js
// POST /api/generate с model: "llava" + images: [base64]
const screenshot = screencapture → base64;
const response = await ollama.generate({
  model: 'llava',
  prompt: 'Опиши что на экране',
  images: [screenshotBase64]
});
```

**code-agent.js:**
```js
// AI-разработчик: LLM получает код файла, предлагает изменения
// 1. read_code(path) → содержимое файла
// 2. LLM генерирует edit (find/replace)
// 3. edit_code(path, find, replace) → применение
// 4. run_tests() → проверка
// Цикл продолжается пока тесты не пройдут
```

**autopilot.js:**
```js
// Автономный режим: LLM сама ставит себе задачи и выполняет
// while (tasks remaining) {
//   task = llm.planNextTask(context)
//   result = tools.execute(task.tool, task.args)
//   llm.evaluate(result) → корректировка
// }
```

**embeddings.js:**
```js
// POST /api/embeddings с model: "nomic-embed-text"
const vector = await ollama.embed(text);
hnswlib.addPoint(vector, id);
// search_memory → cosine similarity top-K
```

**perplexity.js (локальная альтернатива):**
```js
// 1. SearXNG (self-hosted) или Google search через browser.js
// 2. Собрать top-5 результатов
// 3. firecrawl.js → текст каждой страницы
// 4. LLM суммаризация: "Вот что я нашёл..."
```

**firecrawl.js:**
```js
// fetch(url) → HTML → readability → turndown → markdown
const html = await fetch(url).then(r => r.text());
const article = new Readability(html).parse();
const markdown = turndown.turndown(article.content);
```

**Проверка:** Каждый модуль тестируется отдельно через tools.js

---

### Фаза 6: macOS интеграция
**Файлы:** `screen.js`, `calendar-mail.js`, `geo.js`, `news.js`, `youtube.js`, `briefing.js`, `wellness.js`, `assistant.js`, `emotion.js`

| Файл            | Из Python              | Что делает                                    |
|-----------------|------------------------|-----------------------------------------------|
| screen.js       | screen.py (206)        | polling активного приложения (setInterval)    |
| calendar-mail.js| calendar_mail.py (256) | AppleScript календарь + почта                 |
| geo.js          | geo.py (89)            | время, погода (wttr.in), часовой пояс          |
| news.js         | news.py (115)          | RSS парсер (rss-parser)                        |
| youtube.js      | youtube.py (159)       | yt-dlp subprocess + LLM пересказ              |
| briefing.js     | briefing.py (279)      | утренний/вечерний брифинг + трекинг времени    |
| wellness.js     | wellness.py (133)      | напоминания (ioreg idle + setInterval)         |
| assistant.js    | assistant.py (84)      | проактивные подсказки                          |
| emotion.js      | emotion.py (84)        | анализ эмоций (sidecar или wasm)              |

**Ключевые решения:**
- Background потоки Python → `setInterval` в Node
- `screen.js` polling каждые 30с через `osascript`
- `wellness.js` проверка idle через `ioreg` каждые 60с
- `briefing.js` проверка времени каждый час
- `emotion.js` — wav анализ через STT sidecar (добавить endpoint)
- `youtube.js` — `yt-dlp` через child_process (без изменений)
- `news.js` — `rss-parser` вместо ручного XML парсинга

**Проверка:** Утренний брифинг работает, wellness напоминает об отдыхе

---

### Фаза 7: Тесты + macOS приложение
**Файлы:** `tests/`, `Jarvis.app/`

**Тесты:**
- Фреймворк: `node:test` (встроенный в Node 18+) или `vitest`
- Перенос 127 тестов из Python `tests/`
- Покрытие: tools, commands, memory, agent, screen, news, geo, youtube
- Моки: `child_process.execFile`, `fetch`, `fs`

**Jarvis.app:**
```
Jarvis.app/
  Contents/
    Info.plist           bundle identifier, name, icon
    MacOS/
      launch.sh          #!/bin/bash → cd project && node index.js
    Resources/
      icon.icns          иконка JARVIS
```

---

## Соответствие модулей Python → Node.js

| Python модуль          | Строк | → Node.js файл(ы)                    |
|------------------------|-------|--------------------------------------|
| config.py              |   249 | config.js                            |
| macos_utils.py         |    47 | osa.js                               |
| stt.py                 |   155 | audio.js + sidecars/stt_server.py    |
| tts.py                 |   449 | tts.js + sidecars/tts_server.py      |
| llm.py                 |   236 | llm.js + history.js                  |
| commands.py            |   793 | commands.js                          |
| tools.py               |   801 | tools.js                             |
| agent.py               |    93 | agent.js + code-agent.js             |
| geo.py                 |    89 | geo.js                               |
| news.py                |   115 | news.js                              |
| webtools.py            |    71 | perplexity.js + firecrawl.js         |
| screen.py              |   206 | screen.js                            |
| memory_store.py        |   235 | memory.js                            |
| briefing.py            |   279 | briefing.js                          |
| wellness.py            |   133 | wellness.js                          |
| assistant.py           |    84 | assistant.js                         |
| emotion.py             |    84 | emotion.js                           |
| ptt.py                 |    88 | (встроен в audio.js / public WebRTC) |
| browser_agent.py       |   169 | browser.js (Playwright)              |
| youtube.py             |   159 | youtube.js                           |
| calendar_mail.py       |   256 | calendar-mail.js                     |
| weather_helper.py      |     8 | (merged в geo.js)                    |
| state.py               |     7 | state.js                             |
| main.py                |   253 | server.js + index.js                 |
| jarvis_voice.py        |    10 | index.js                             |

---

## Сохранение данных

| Python файл                    | → Node.js файл              |
|--------------------------------|-----------------------------|
| .jarvis_memory.json            | memory/dialog.json          |
| .jarvis_memory_store.json      | memory/store.json           |
| .jarvis_briefing_state.json    | memory/briefing.json        |
| .jarvis_work_log.json          | memory/worklog.json         |
| .tts_cache/                    | .tts_cache/ (без изменений) |
| ru_RU-dmitri-medium.onnx       | models/ (без изменений)     |
| jarvis-voice-pack_*/           | voice-pack/ (без изменений) |

Скрипт миграции данных: `migrate-data.js` — читает старые JSON, пишет в `memory/`.

---

## Порядок реализации

```
Фаза 1 (каркас)           ~2 часа
    ↓
Фаза 2 (tools + commands) ~3 часа
    ↓
Фаза 3 (server + WebRTC)  ~2 часа
    ↓
Фаза 4 (audio + tts)      ~2 часа
    ↓
Фаза 5 (новые модули)     ~4 часа
    ↓
Фаза 6 (macOS интеграция) ~2 часа
    ↓
Фаза 7 (тесты + app)      ~2 часа
                            ──────
                            ~17 часов
```

Каждая фаза заканчивается рабочей проверкой — можно остановиться
на любой фазе и иметь частично работающий ассистент.
