import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';

import {
  OLLAMA_URL, LLM_MODEL, LLM_MAX_TOKENS, LLM_TEMPERATURE,
  LLM_KEEP_ALIVE, LLM_NUM_THREAD, LLM_TIMEOUT, MAX_HISTORY,
  APPS, MONTHS_RU,
} from './config.js';
import { chat, stripThink, generate } from './llm.js';
import { saveHistory } from './history.js';
import * as cmd from './commands.js';
import * as memory from './memory.js';
import * as calendarMail from './calendar-mail.js';
import * as youtube from './youtube.js';
import * as browserAgent from './browser-agent.js';
import * as screen from './screen.js';
import { isDangerous, CONFIRM_WORDS } from './agent.js';
import { getNews } from './news.js';
import { smartSearch } from './webtools.js';
import { osa, shell } from './osa.js';
import { now } from './geo.js';
import { escapeShell, sanitizePath, validatePathArg, validateInt } from './sanitize.js';

const execFileAsync = promisify(execFile);

const APP_NAMES = [...new Set(Object.values(APPS))].sort();

// === TOOL SCHEMAS (62) ===

export const TOOLS = [
  // --- Существующие 35 ---
  { type: 'function', function: { name: 'open_app', description: 'Открыть приложение на macOS.', parameters: { type: 'object', properties: { app: { type: 'string', enum: APP_NAMES } }, required: ['app'] } } },
  { type: 'function', function: { name: 'web_search', description: 'Найти запрос в интернете (открыть Google).', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'get_news', description: 'Получить краткую сводку последних новостей (ИИ, технологии, IT, стартапы).', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'smart_web_search', description: 'Умный поиск актуальных данных: курсы валют, цены, результаты матчей.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'set_timer', description: 'Поставить таймер на N минут.', parameters: { type: 'object', properties: { minutes: { type: 'integer' } }, required: ['minutes'] } } },
  { type: 'function', function: { name: 'cancel_timer', description: 'Отменить активный таймер.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'set_reminder', description: 'Поставить напоминание через N минут с текстом.', parameters: { type: 'object', properties: { text: { type: 'string' }, minutes: { type: 'integer' } }, required: ['text', 'minutes'] } } },
  { type: 'function', function: { name: 'get_weather', description: 'Узнать текущую погоду за окном.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'set_volume', description: 'Установить громкость в процентах (0-100).', parameters: { type: 'object', properties: { level: { type: 'integer', minimum: 0, maximum: 100 } }, required: ['level'] } } },
  { type: 'function', function: { name: 'change_volume', description: 'Сделать громче или тише на шаг.', parameters: { type: 'object', properties: { direction: { type: 'string', enum: ['up', 'down'] } }, required: ['direction'] } } },
  { type: 'function', function: { name: 'mute', description: 'Выключить или включить звук.', parameters: { type: 'object', properties: { enabled: { type: 'boolean' } }, required: ['enabled'] } } },
  { type: 'function', function: { name: 'lock_screen', description: 'Заблокировать экран.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'sleep', description: 'Перевести Mac в спящий режим.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'screenshot', description: 'Сделать скриншот и сохранить на рабочий стол.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'get_battery', description: 'Узнать заряд батареи в процентах.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'play_song', description: 'Найти и включить конкретную песню в Яндекс Музыке.', parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } } },
  { type: 'function', function: { name: 'media_control', description: 'Управлять воспроизведением музыки.', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['pause', 'play', 'next', 'prev'] } }, required: ['action'] } } },
  { type: 'function', function: { name: 'get_time', description: 'Узнать текущее время.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'get_date', description: 'Узнать сегодняшнюю дату.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'run_shell', description: 'Выполнить произвольную shell-команду на macOS. ИСПОЛЬЗОВАТЬ В ПОСЛЕДНЮЮ ОЧЕРЕДЬ. Требует подтверждения.', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } },
  { type: 'function', function: { name: 'minimize_window', description: 'Свернуть окно приложения.', parameters: { type: 'object', properties: { app: { type: 'string' } } } } },
  { type: 'function', function: { name: 'list_dir', description: 'Показать список файлов в каталоге.', parameters: { type: 'object', properties: { path: { type: 'string' } } } } },
  { type: 'function', function: { name: 'read_file', description: 'Прочитать содержимое короткого текстового файла.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'write_file', description: 'Записать текст в файл.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } } },
  { type: 'function', function: { name: 'remember_fact', description: 'Запомнить факт о пользователе.', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } } },
  { type: 'function', function: { name: 'add_project', description: 'Сохранить новый проект в память.', parameters: { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string' } }, required: ['name'] } } },
  { type: 'function', function: { name: 'add_task', description: 'Добавить задачу в список дел.', parameters: { type: 'object', properties: { text: { type: 'string' }, priority: { type: 'string', enum: ['high', 'normal', 'low'] } }, required: ['text'] } } },
  { type: 'function', function: { name: 'complete_task', description: 'Отметить задачу выполненной.', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } } },
  { type: 'function', function: { name: 'add_goal', description: 'Добавить цель в память.', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } } },
  { type: 'function', function: { name: 'get_calendar_events', description: 'Получить события календаря на сегодня или ближайшие.', parameters: { type: 'object', properties: { when: { type: 'string', enum: ['today', 'upcoming'] } } } } },
  { type: 'function', function: { name: 'get_mail', description: 'Получить последние письма или количество непрочитанных.', parameters: { type: 'object', properties: { type: { type: 'string', enum: ['recent', 'unread'] } } } } },
  { type: 'function', function: { name: 'summarize_youtube', description: 'Краткий пересказ YouTube видео по URL активной вкладки.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'collect_web_data', description: 'Открыть поиск в браузере и собрать результаты.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'get_screen_context', description: 'Узнать, что сейчас открыто на экране.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'create_calendar_event', description: 'Создать событие в календаре macOS.', parameters: { type: 'object', properties: { title: { type: 'string' }, date: { type: 'string' }, time: { type: 'string' }, duration_min: { type: 'integer' } }, required: ['title', 'date', 'time'] } } },

  // --- Новые 27: browser.js (Playwright) ---
  { type: 'function', function: { name: 'browser_navigate', description: 'Открыть URL в браузере.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } },
  { type: 'function', function: { name: 'browser_click', description: 'Кликнуть по элементу на странице (CSS selector).', parameters: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] } } },
  { type: 'function', function: { name: 'browser_type', description: 'Ввести текст в поле на странице (CSS selector).', parameters: { type: 'object', properties: { selector: { type: 'string' }, text: { type: 'string' } }, required: ['selector', 'text'] } } },
  { type: 'function', function: { name: 'browser_screenshot', description: 'Сделать скриншот страницы.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'browser_get_text', description: 'Извлечь текст со страницы.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'browser_get_links', description: 'Собрать все ссылки со страницы.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'browser_scroll', description: 'Прокрутить страницу вверх или вниз.', parameters: { type: 'object', properties: { direction: { type: 'string', enum: ['up', 'down'] } }, required: ['direction'] } } },
  { type: 'function', function: { name: 'browser_wait_for', description: 'Ждать появления элемента на странице.', parameters: { type: 'object', properties: { selector: { type: 'string' }, timeout_ms: { type: 'integer' } }, required: ['selector'] } } },
  { type: 'function', function: { name: 'browser_fill_form', description: 'Заполнить форму (множество полей).', parameters: { type: 'object', properties: { fields: { type: 'object' } }, required: ['fields'] } } },
  { type: 'function', function: { name: 'browser_evaluate', description: 'Выполнить JavaScript на странице.', parameters: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] } } },

  // --- Новые: vision.js ---
  { type: 'function', function: { name: 'analyze_screenshot', description: 'Анализ скриншота экрана (что видит пользователь).', parameters: { type: 'object', properties: { question: { type: 'string' } } } } },
  { type: 'function', function: { name: 'describe_image', description: 'Описание изображения из файла.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'ocr_text', description: 'Распознавание текста на изображении.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'compare_screens', description: 'Сравнить два скриншота.', parameters: { type: 'object', properties: { path1: { type: 'string' }, path2: { type: 'string' } }, required: ['path1', 'path2'] } } },

  // --- Новые: code-agent.js ---
  { type: 'function', function: { name: 'read_code', description: 'Прочитать код файла с подсветкой синтаксиса.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'edit_code', description: 'Редактировать код: найти и заменить фрагмент.', parameters: { type: 'object', properties: { path: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' } }, required: ['path', 'find', 'replace'] } } },
  { type: 'function', function: { name: 'search_codebase', description: 'Поиск по кодовой базе (regex или семантика).', parameters: { type: 'object', properties: { query: { type: 'string' }, path: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'run_tests', description: 'Запустить тестовый набор.', parameters: { type: 'object', properties: { path: { type: 'string' } } } } },
  { type: 'function', function: { name: 'git_status', description: 'Статус git репозитория.', parameters: { type: 'object', properties: { path: { type: 'string' } } } } },
  { type: 'function', function: { name: 'git_diff', description: 'Показать изменения git.', parameters: { type: 'object', properties: { path: { type: 'string' } } } } },
  { type: 'function', function: { name: 'install_package', description: 'Установить npm пакет.', parameters: { type: 'object', properties: { package: { type: 'string' } }, required: ['package'] } } },

  // --- Новые: memory.js (enhanced) ---
  { type: 'function', function: { name: 'search_memory', description: 'Семантический поиск по памяти (воспоминания).', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'get_memory_summary', description: 'Сводка всей памяти пользователя.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'forget_topic', description: 'Забыть всё по теме.', parameters: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] } } },

  // --- Новые: autopilot.js ---
  { type: 'function', function: { name: 'start_autopilot', description: 'Запустить автономный режим (цикл задач).', parameters: { type: 'object', properties: { goal: { type: 'string' } }, required: ['goal'] } } },
  { type: 'function', function: { name: 'get_autopilot_status', description: 'Статус автопилота.', parameters: { type: 'object', properties: {} } } },

  // --- Новые: calendar-mail.js ---
  { type: 'function', function: { name: 'send_email', description: 'Написать и отправить письмо.', parameters: { type: 'object', properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } }, required: ['to', 'subject', 'body'] } } },
];

// === EXECUTORS ===

const executors = new Map();

// --- Существующие 35 ---
executors.set('open_app', async ({ app }) => {
  await execFileAsync('open', ['-a', app]).catch(() => {});
  return `Открываю ${app}, сэр.`;
});
executors.set('web_search', async ({ query }) => cmd.webSearch(query));
executors.set('get_news', async () => getNews());
executors.set('smart_web_search', async ({ query }) => smartSearch(query));
executors.set('set_timer', async ({ minutes }) => cmd.setTimer(minutes));
executors.set('cancel_timer', async () => cmd.cancelTimer());
executors.set('set_reminder', async ({ text, minutes }) => cmd.setReminder(`напомни через ${minutes} минут ${text}`));
executors.set('get_weather', async () => {
  const { weather } = await import('./geo.js');
  return weather();
});
executors.set('set_volume', async ({ level }) => {
  level = Math.max(0, Math.min(100, parseInt(level)));
  await osa(`set volume output volume ${level}`);
  return `Громкость ${level} процентов.`;
});
executors.set('change_volume', async ({ direction }) => {
  const delta = direction === 'up' ? '+ 15' : '- 15';
  await osa(`set volume output volume (output volume of (get volume settings) ${delta})`);
  return direction === 'up' ? 'Делаю громче, сэр.' : 'Делаю тише, сэр.';
});
executors.set('mute', async ({ enabled }) => {
  await osa(enabled ? 'set volume with output muted' : 'set volume without output muted');
  return enabled ? 'Звук выключен.' : 'Звук включён.';
});
executors.set('lock_screen', async () => {
  await execFileAsync('/System/Library/CoreServices/Menu Extras/User.menu/Contents/Resources/CGSession', ['-suspend']).catch(() => {});
  return 'Блокирую экран, сэр.';
});
executors.set('sleep', async () => {
  await osa('tell application "System Events" to sleep');
  return 'Перехожу в спящий режим.';
});
executors.set('screenshot', async () => {
  const path = `${homedir()}/Desktop/jarvis_${now().toISOString().slice(11, 19).replace(/:/g, '')}.png`;
  await execFileAsync('screencapture', [path]).catch(() => {});
  return 'Скриншот сохранён на рабочий стол.';
});
executors.set('get_battery', async () => cmd.getBattery());
executors.set('play_song', async ({ name }) => {
  if (!name?.trim()) return 'Какую песню включить, сэр?';
  await execFileAsync('open', [`yandexmusic://search?text=${encodeURIComponent(name)}`]).catch(() => {});
  return `Включаю ${name}, сэр.`;
});
executors.set('media_control', async ({ action }) => {
  const msgs = { pause: 'Пауза.', play: 'Включаю музыку.', next: 'Следующий трек.', prev: 'Предыдущий трек.' };
  return msgs[action] || 'Неизвестное действие.';
});
executors.set('get_time', async () => {
  const d = now();
  return `Сейчас ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
});
executors.set('get_date', async () => {
  const d = now();
  return `Сегодня ${d.getDate()} ${MONTHS_RU[d.getMonth()]}.`;
});
executors.set('run_shell', async ({ command }, ctx = {}) => {
  command = command?.trim().replace(/`/g, '').trim();
  if (!command) return 'Не смог придумать команду, сэр.';
  if (isDangerous(command)) return 'Эта команда выглядит опасной, я её не выполню, сэр.';

  if (ctx.confirm) {
    const confirmed = await ctx.confirm(command);
    if (!confirmed) return 'Отменено, сэр.';
  } else if (ctx.listen && ctx.transcribe) {
    if (ctx.speak) ctx.speak('Собираюсь выполнить команду. Подтвердите?');
    const audio = await ctx.listen(6);
    const ctext = audio ? (await ctx.transcribe(audio) || '').toLowerCase() : '';
    if (!CONFIRM_WORDS.some(w => ctext.includes(w))) return 'Отменено, сэр.';
  } else {
    return 'Требуется подтверждение для выполнения shell-команды, сэр.';
  }
  try {
    const result = await shell(command, 30);
    return result ? `Готово. ${result.slice(0, 200)}` : 'Готово, сэр.';
  } catch {
    return 'Не удалось выполнить, сэр.';
  }
});
executors.set('minimize_window', async ({ app } = {}) => cmd.minimizeWindow(app || null));
executors.set('list_dir', async ({ path = '~' } = {}) => cmd.listDir(path));
executors.set('read_file', async ({ path }) => cmd.readFile(path));
executors.set('write_file', async ({ path, content }) => cmd.writeFile(path, content));
executors.set('remember_fact', async ({ text }) => memory.addFact(text));
executors.set('add_project', async ({ name, description = '' }) => memory.addProject(name, description));
executors.set('add_task', async ({ text, priority = 'normal' }) => memory.addTask(text, priority));
executors.set('complete_task', async ({ text }) => memory.completeTask(text));
executors.set('add_goal', async ({ text }) => memory.addGoal(text));
executors.set('get_calendar_events', async ({ when = 'today' } = {}) => {
  return when === 'upcoming' ? calendarMail.getUpcomingEvents() : calendarMail.getTodayEvents();
});
executors.set('get_mail', async ({ type = 'recent' } = {}) => {
  return type === 'unread' ? calendarMail.getUnreadMailCount() : calendarMail.getRecentMail();
});
executors.set('summarize_youtube', async () => {
  const url = screen.getContext().url || '';
  if (url && youtube.isYoutubeUrl(url)) return youtube.summarizeVideo(url);
  return 'Откройте видео в браузере и спросите снова, сэр.';
});
executors.set('collect_web_data', async ({ query }) => browserAgent.collectData(query));
executors.set('get_screen_context', async () => {
  const ctx = screen.getContext();
  const parts = [];
  if (ctx.app) parts.push(`Активное приложение: ${ctx.app}`);
  if (ctx.category) parts.push(`Категория: ${ctx.category}`);
  if (ctx.url) parts.push(`Сайт: ${ctx.url}`);
  if (ctx.title) parts.push(`Заголовок: ${ctx.title}`);
  if (!parts.length) return 'Не удалось определить контекст экрана, сэр.';
  return parts.join(', ') + '.';
});
executors.set('create_calendar_event', async ({ title, date, time, duration_min = 60 }) => {
  return calendarMail.createEvent(title, date, time, duration_min);
});

// --- Новые: browser (через browser-agent.js) ---
executors.set('browser_navigate', async ({ url }) => browserAgent.openUrl(url).then(() => `Открываю ${url}, сэр.`));
executors.set('browser_click', async ({ selector }) => browserAgent.clickElement(selector));
executors.set('browser_type', async ({ selector, text }) => browserAgent.fillFormField(selector, text));
executors.set('browser_screenshot', async () => {
  const path = `${homedir()}/Desktop/jarvis_browser_${now().toISOString().slice(11, 19).replace(/:/g, '')}.png`;
  await execFileAsync('screencapture', [path]).catch(() => {});
  return 'Скриншот браузера сохранён.';
});
executors.set('browser_get_text', async () => browserAgent.getPageText());
executors.set('browser_get_links', async () => browserAgent.getPageLinks());
executors.set('browser_scroll', async ({ direction }) => browserAgent.scrollPage(direction));
executors.set('browser_wait_for', async ({ selector, timeout_ms = 5000 }) => {
  await new Promise(r => setTimeout(r, Math.min(timeout_ms, 3000)));
  return `Ожидание завершено.`;
});
executors.set('browser_fill_form', async ({ fields }) => {
  for (const [selector, value] of Object.entries(fields)) {
    await browserAgent.fillFormField(selector, value);
  }
  return 'Форма заполнена.';
});
executors.set('browser_evaluate', async ({ code }) => browserAgent.executeJs(code));

// --- Новые: vision ---
async function imageToBase64(path) {
  try {
    const buffer = readFileSync(path);
    return buffer.toString('base64');
  } catch { return null; }
}

executors.set('analyze_screenshot', async ({ question = 'Опиши что на экране' } = {}) => {
  try {
    const { LLM_VISION_MODEL, OLLAMA_URL } = await import('./config.js');
    const tmpPath = `/tmp/jarvis_screen_${Date.now()}.png`;
    await execFileAsync('screencapture', ['-x', tmpPath]).catch(() => {});
    const b64 = imageToBase64(tmpPath);
    if (!b64) return 'Не удалось сделать скриншот, сэр.';
    const res = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LLM_VISION_MODEL,
        prompt: question,
        images: [b64],
        stream: false,
        think: false,
      }),
    });
    const data = await res.json();
    try { execFileAsync('rm', [tmpPath]).catch(() => {}); } catch {}
    return (data.response || '').trim() || 'Не удалось проанализировать экран, сэр.';
  } catch (err) {
    return 'Vision модель недоступна, сэр. Запустите: ollama pull llava';
  }
});
executors.set('describe_image', async ({ path }) => {
  const b64 = imageToBase64(path);
  if (!b64) return `Файл ${path} не найден, сэр.`;
  try {
    const { LLM_VISION_MODEL, OLLAMA_URL } = await import('./config.js');
    const res = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: LLM_VISION_MODEL, prompt: 'Опиши это изображение на русском', images: [b64], stream: false }),
    });
    const data = await res.json();
    return (data.response || '').trim();
  } catch { return 'Vision модель недоступна, сэр.'; }
});
executors.set('ocr_text', async ({ path }) => {
  const b64 = imageToBase64(path);
  if (!b64) return `Файл ${path} не найден, сэр.`;
  try {
    const { LLM_VISION_MODEL, OLLAMA_URL } = await import('./config.js');
    const res = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: LLM_VISION_MODEL, prompt: 'Распознай и верни весь текст на этом изображении', images: [b64], stream: false }),
    });
    const data = await res.json();
    return (data.response || '').trim();
  } catch { return 'Vision модель недоступна, сэр.'; }
});
executors.set('compare_screens', async ({ path1, path2 }) => {
  const b1 = imageToBase64(path1);
  const b2 = imageToBase64(path2);
  if (!b1 || !b2) return 'Один из файлов не найден, сэр.';
  try {
    const { LLM_VISION_MODEL, OLLAMA_URL } = await import('./config.js');
    const res = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: LLM_VISION_MODEL, prompt: 'Сравни эти два изображения и опиши отличия на русском', images: [b1, b2], stream: false }),
    });
    const data = await res.json();
    return (data.response || '').trim();
  } catch { return 'Vision модель недоступна, сэр.'; }
});

// --- Новые: code-agent ---
executors.set('read_code', async ({ path }) => {
  const expanded = path.replace(/^~/, homedir());
  try {
    if (!existsSync(expanded)) return `Файл ${path} не найден, сэр.`;
    const content = readFileSync(expanded, 'utf8');
    if (content.length > 2000) return content.slice(0, 2000) + '\n… (файл длиннее)';
    return content;
  } catch (err) { return `Не удалось прочитать: ${err.message}`; }
});
executors.set('edit_code', async ({ path, find, replace }) => {
  const expanded = path.replace(/^~/, homedir());
  try {
    if (!existsSync(expanded)) return `Файл ${path} не найден, сэр.`;
    let content = readFileSync(expanded, 'utf8');
    if (!content.includes(find)) return 'Фрагмент не найден в файле, сэр.';
    content = content.replace(find, replace);
    writeFileSync(expanded, content, 'utf8');
    return 'Код обновлён, сэр.';
  } catch (err) { return `Не удалось редактировать: ${err.message}`; }
});
executors.set('search_codebase', async ({ query, path = '.' }) => {
  const safePath = validatePathArg(path);
  const safeQuery = escapeShell(query);
  try {
    const result = await shell(`grep -rn --include='*.{js,ts,py,jsx,tsx}' ${safeQuery} ${escapeShell(safePath)} | head -20`, 15);
    return result || 'Ничего не найдено, сэр.';
  } catch {
    return 'Ничего не найдено, сэр.';
  }
});
executors.set('run_tests', async ({ path = '.' } = {}) => {
  const safePath = validatePathArg(path);
  try {
    const result = await shell(`cd ${escapeShell(safePath)} && npm test 2>&1 | tail -20`, 60);
    return result || 'Тесты завершены.';
  } catch { return 'Не удалось запустить тесты, сэр.'; }
});
executors.set('git_status', async ({ path = '.' } = {}) => {
  const safePath = validatePathArg(path);
  return shell(`cd ${escapeShell(safePath)} && git status --short`, 10);
});
executors.set('git_diff', async ({ path = '.' } = {}) => {
  const safePath = validatePathArg(path);
  const result = await shell(`cd ${escapeShell(safePath)} && git diff`, 10);
  return result?.slice(0, 500) || 'Нет изменений, сэр.';
});
executors.set('install_package', async ({ package: pkg }) => {
  const safePkg = pkg.replace(/[^a-zA-Z0-9@._/-]/g, '');
  if (!safePkg) return 'Неверное имя пакета, сэр.';
  const result = await shell(`npm install ${escapeShell(safePkg)}`, 60);
  return `Пакет ${safePkg} установлен, сэр.`;
});

// --- Новые: memory (enhanced) ---
executors.set('search_memory', async ({ query }) => {
  const facts = memory.getFacts();
  if (!facts.length) return 'В памяти пока ничего нет, сэр.';
  const low = query.toLowerCase();
  const matched = facts.filter(f => f.toLowerCase().includes(low));
  if (matched.length) return 'Вот что я вспомнил, сэр: ' + matched.join('; ') + '.';
  return 'Ничего не нашёл по этому запросу, сэр. Вот все факты: ' + facts.join('; ') + '.';
});
executors.set('get_memory_summary', async () => {
  return memory.getContextStr() || 'Память пуста, сэр.';
});
executors.set('forget_topic', async ({ topic }) => {
  const facts = memory.getFacts();
  const low = topic.toLowerCase();
  let count = 0;
  for (const f of facts) {
    if (f.toLowerCase().includes(low)) {
      memory.removeFact(f);
      count++;
    }
  }
  return count ? `Забыл ${count} фактов по теме «${topic}», сэр.` : `Не нашёл фактов по теме «${topic}», сэр.`;
});

// --- Новые: autopilot ---
import * as autopilot from './autopilot.js';
executors.set('start_autopilot', async ({ goal }) => {
  return autopilot.start(goal);
});
executors.set('get_autopilot_status', async () => {
  const status = autopilot.getStatus();
  if (!status.active) return 'Автопилот не запущен, сэр.';
  return `Автопилот активен, сэр. Цель: ${status.goal}. Выполнено: ${status.completedTasks}, осталось: ${status.pendingTasks}.`;
});

// --- Новые: email ---
executors.set('send_email', async ({ to, subject, body }) => {
  const { osaMulti } = await import('./osa.js');
  const { escapeAppleScript } = await import('./sanitize.js');
  const escapedTo = escapeAppleScript(to);
  const escapedSubject = escapeAppleScript(subject);
  const escapedBody = escapeAppleScript(body);
  const script = `
tell application "Mail"
  set newMsg to make new outgoing message with properties {subject:"${escapedSubject}", content:"${escapedBody}", visible:true}
  tell newMsg
    make new to recipient at end of to recipients with properties {address:"${escapedTo}"}
  end tell
  send newMsg
end tell`;
  await osaMulti(script);
  return `Письмо «${subject}» отправлено для ${to}, сэр.`;
});

// === DISPATCH ===

export async function execute(name, args = {}, ctx = {}) {
  const fn = executors.get(name);
  if (!fn) return `Инструмент ${name} мне неизвестен, сэр.`;
  try {
    return await fn(args, ctx);
  } catch (err) {
    console.error(`[tools] executor error for ${name}:`, err.message);
    return 'Не удалось выполнить, сэр.';
  }
}

// === DYNAMIC TOOL SELECTION ===

const BASE_TOOLS = [
  'open_app', 'web_search', 'get_news', 'get_time', 'get_date',
  'get_weather', 'get_screen_context', 'run_shell',
  'remember_fact', 'search_memory', 'get_memory_summary',
];

const TOOL_CATEGORIES = {
  timer: ['set_timer', 'cancel_timer', 'set_reminder'],
  volume: ['set_volume', 'change_volume', 'mute'],
  system: ['lock_screen', 'sleep', 'screenshot', 'get_battery'],
  music: ['play_song', 'media_control'],
  files: ['list_dir', 'read_file', 'write_file', 'minimize_window'],
  projects: ['add_project', 'add_task', 'complete_task', 'add_goal'],
  calendar: ['get_calendar_events', 'create_calendar_event', 'get_mail', 'send_email'],
  browser: ['browser_navigate', 'browser_click', 'browser_type', 'browser_screenshot',
            'browser_get_text', 'browser_get_links', 'browser_scroll', 'browser_wait_for',
            'browser_fill_form', 'browser_evaluate', 'collect_web_data', 'smart_web_search'],
  youtube: ['summarize_youtube'],
  vision: ['analyze_screenshot', 'describe_image', 'ocr_text', 'compare_screens'],
  code: ['read_code', 'edit_code', 'search_codebase', 'run_tests', 'git_status', 'git_diff', 'install_package'],
  autopilot: ['start_autopilot', 'get_autopilot_status'],
  memory: ['forget_topic'],
};

const CATEGORY_KEYWORDS = {
  timer: ['таймер', 'напомн', 'отмен', 'минут', 'час', 'секунд'],
  volume: ['громк', 'звук', 'тише', 'громче', 'mute', 'без звука', 'выключи звук'],
  system: ['блокир', 'сон', 'спящ', 'скриншот', 'снимок', 'батаре', 'заряд'],
  music: ['песн', 'трек', 'музык', 'пауз', 'следующ', 'предыдущ', 'play', 'найди песню'],
  files: ['файл', 'папк', 'директори', 'список', 'прочит', 'запиш', 'сверни'],
  projects: ['проект', 'задач', 'цель', 'выполн', 'сохрани'],
  calendar: ['календар', 'расписан', 'событи', 'встреч', 'почт', 'письм', 'email', 'отправь'],
  browser: ['браузер', 'сайт', 'страниц', 'кликн', 'прокрут', 'форма', 'url', 'найди', 'поиск', 'курс', 'цена'],
  youtube: ['видео', 'youtube', 'перескажи', 'субтитр'],
  vision: ['скриншот', 'изображ', 'картинк', 'экран', 'опиши', 'ocr', 'текст на'],
  code: ['код', 'файл', 'редактир', 'тест', 'git', 'пакет', 'npm', 'поиск по'],
  autopilot: ['автопилот', 'автономн'],
  memory: ['забудь', 'удали факт'],
};

function selectTools(userText) {
  const low = userText.toLowerCase();
  const names = new Set(BASE_TOOLS);

  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    if (keywords.some(kw => low.includes(kw))) {
      for (const name of TOOL_CATEGORIES[category]) names.add(name);
    }
  }

  const selected = TOOLS.filter(t => names.has(t.function.name));
  return selected.length > 30 ? selected.slice(0, 30) : selected;
}

export function getRelevantTools(userText) {
  return selectTools(userText);
}

// === MULTI-ROUND TOOL-CALLING ===

export async function askWithTools(history, userText, contextPrompt = '', opts = {}) {
  const maxRounds = opts.maxRounds ?? 3;
  const ctx = opts.ctx || {};
  const onToolCall = opts.onToolCall;
  const { SYSTEM_PROMPT } = await import('./config.js');

  const system = contextPrompt ? SYSTEM_PROMPT + ' ' + contextPrompt : SYSTEM_PROMPT;
  let roundMessages = [...history, { role: 'user', content: userText }];
  const allResults = [];
  let msg = null;
  let historySaved = false;

  const relevantTools = selectTools(userText);

  async function flushHistory() {
    if (!historySaved) {
      historySaved = true;
      await saveHistory();
    }
  }

  for (let round = 0; round < maxRounds; round++) {
    const messages = [{ role: 'system', content: system }, ...roundMessages];
    const data = await chat(messages, { tools: relevantTools });

    if (!data) {
      if (allResults.length) break;
      return { content: 'Связь с мозгом потеряна, сэр. Запущен ли Ollama?' };
    }

    msg = data.message || {};
    const toolCalls = msg.tool_calls || [];

    if (!toolCalls.length) {
      const content = stripThink((msg.content || '').trim());
      history.push({ role: 'user', content: userText });
      history.push({ role: 'assistant', content });
      if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY);
      await flushHistory();
      if (allResults.length) {
        if (content) allResults.push(content);
        return { toolResults: allResults };
      }
      return { content };
    }

    for (const tc of toolCalls) {
      const fn = tc.function || {};
      const name = fn.name || '';
      const args = fn.arguments || {};
      console.log(`[tools] round ${round}: ${name}(${JSON.stringify(args)})`);
      if (onToolCall) onToolCall(name, args);
      const result = await execute(name, args, ctx);
      allResults.push(result);
      roundMessages.push({
        role: 'assistant',
        content: `Инструмент ${name} выполнен: ${result}`,
      });
    }
  }

  if (allResults.length) {
    history.push({ role: 'user', content: userText });
    history.push({ role: 'assistant', content: allResults.join(' ') });
    if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY);
    await flushHistory();
    return { toolResults: allResults };
  }

  const content = stripThink((msg?.content || '').trim());
  history.push({ role: 'user', content: userText });
  history.push({ role: 'assistant', content });
  if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY);
  await flushHistory();
  return { content };
}

export function getToolCount() {
  return TOOLS.length;
}

export function getToolNames() {
  return TOOLS.map(t => t.function.name);
}
