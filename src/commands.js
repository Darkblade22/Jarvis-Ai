import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, extname } from 'node:path';
import { osa, notify as _notify } from './osa.js';
import { speak } from './tts.js';
import { state } from './state.js';
import { APPS, MONTHS_RU, PLAY_BTN_OFFSET, SEARCH_LOAD_SEC, DEFAULT_TIMEZONE } from './config.js';
import { now, weather as getWeather, getCity } from './geo.js';
import { getNews, isNewsRequest } from './news.js';
import { needsWebLookup, smartSearch } from './webtools.js';
import * as memory from './memory.js';
import * as calendarMail from './calendar-mail.js';
import * as youtube from './youtube.js';
import * as browserAgent from './browser-agent.js';
import * as screen from './screen.js';
import { escapeAppleScript, safeResolvePath } from './sanitize.js';

const execFileAsync = promisify(execFile);

const _commands = [];

function command(func) {
  _commands.push(func);
  return func;
}

export async function handleCommand(text) {
  const t = text.toLowerCase();
  for (const cmd of _commands) {
    const result = await cmd(t);
    if (result !== null && result !== undefined) return result;
  }
  return null;
}

export const OPEN_WORDS = ['откр', 'запусти', 'запуск', 'включи', 'open', 'запус'];

export async function openApp(t) {
  for (const [keyword, app] of Object.entries(APPS)) {
    if (t.includes(keyword)) {
      await execFileAsync('open', ['-a', app]).catch(() => {});
      return `Открываю ${app}, сэр.`;
    }
  }
  return null;
}

// --- Таймеры ---
const _activeTimers = [];

export function setTimer(minutes) {
  const mins = Math.max(0, parseInt(minutes, 10) || 0);
  const timer = setTimeout(() => {
    const idx = _activeTimers.indexOf(timer);
    if (idx >= 0) _activeTimers.splice(idx, 1);
    _notify('J.A.R.V.I.S.', `Таймер на ${mins} мин завершён, сэр.`);
    speak('Сэр, таймер завершён.');
  }, mins * 60 * 1000);
  timer.unref?.();
  _activeTimers.push(timer);
  return `Таймер на ${mins} минут установлен, сэр.`;
}

export function cancelTimer() {
  if (!_activeTimers.length) return 'Нет активных таймеров, сэр.';
  _activeTimers.forEach(t => clearTimeout(t));
  _activeTimers.length = 0;
  return 'Таймер отменён, сэр.';
}

// --- Напоминания ---
const _activeReminders = [];

export function setReminder(t) {
  const m = t.match(/через\s+(\d+)\s*(минут|час|секунд)/);
  if (!m) return null;
  const amount = parseInt(m[1]);
  const unit = m[2];
  const after = t.split(/через\s+\d+\s*(?:минут\w*|час\w*|секунд\w*)/);
  const what = (after[1] || '').trim().replace(/^[ ,.!?]+|[ ,.!?]+$/g, '');

  let seconds, label;
  if (unit.includes('секунд')) { seconds = amount; label = `${amount} секунд`; }
  else if (unit.includes('час')) { seconds = amount * 3600; label = `${amount} часов`; }
  else { seconds = amount * 60; label = `${amount} минут`; }

  const msg = what || 'напоминание';
  const timer = setTimeout(() => {
    const idx = _activeReminders.indexOf(timer);
    if (idx >= 0) _activeReminders.splice(idx, 1);
    _notify('Напоминание', msg);
    speak(`Сэр, напоминание: ${msg}.`);
  }, seconds * 1000);
  timer.unref?.();
  _activeReminders.push(timer);
  return `Напомню через ${label}: ${msg}, сэр.`;
}

// --- Поиск ---
export async function webSearch(query) {
  query = query.trim().replace(/[,.!?\s]+$/g, '');
  if (!query) return 'Что найти, сэр?';
  await execFileAsync('open', [`https://www.google.com/search?q=${encodeURIComponent(query)}`]).catch(() => {});
  return `Ищу: ${query}`;
}

// --- Батарея ---
export async function getBattery() {
  try {
    const { stdout } = await execFileAsync('pmset', ['-g', 'batt']);
    const m = stdout.match(/(\d+)%/);
    if (m) return `Заряд батареи ${m[1]} процентов, сэр.`;
  } catch {}
  return 'Не удалось узнать заряд, сэр.';
}

// --- Файловые операции ---
export function listDir(path = '~') {
  const expanded = safeResolvePath(path);
  if (!expanded) return `Доступ к каталогу ${path} запрещён, сэр.`;
  try {
    if (!existsSync(expanded) || !statSync(expanded).isDirectory()) {
      return `Каталог ${path} не найден, сэр.`;
    }
    const entries = readdirSync(expanded);
    if (!entries.length) return `Каталог ${path} пуст, сэр.`;
    return entries.sort().slice(0, 30).join(', ');
  } catch (err) {
    return `Каталог ${path} не найден, сэр.`;
  }
}

export function readFile(path, maxChars = 500) {
  const expanded = safeResolvePath(path);
  if (!expanded) return `Доступ к файлу ${path} запрещён, сэр.`;
  try {
    if (!existsSync(expanded) || !statSync(expanded).isFile()) {
      return `Файл ${path} не найден, сэр.`;
    }
    const content = readFileSync(expanded, 'utf8');
    if (content.length > maxChars) return content.slice(0, maxChars) + '… (файл длиннее)';
    return content || '(файл пуст)';
  } catch (err) {
    return `Не удалось прочитать: ${err.message}`;
  }
}

export function writeFile(path, content) {
  const expanded = safeResolvePath(path);
  if (!expanded) return `Запись в ${path} запрещена, сэр.`;
  try {
    writeFileSync(expanded, content, 'utf8');
    return `Сохранено в ${path}, сэр.`;
  } catch (err) {
    return `Не удалось записать: ${err.message}`;
  }
}

export async function minimizeWindow(app = null) {
  const safeApp = app ? escapeAppleScript(app) : null;
  const script = safeApp
    ? `tell application "System Events" to tell process "${safeApp}" to set value of attribute "AXMinimized" of front window to true`
    : 'tell application "System Events" to tell front process to set value of attribute "AXMinimized" of front window to true';
  await osa(script);
  return 'Сворачиваю окно, сэр.';
}

export function setWindowBounds(app, x, y, w, h) {
  const script = `tell application "System Events" to tell process "${app}"
 set position of front window to {${x}, ${y}}
 set size of front window to {${w}, ${h}}
end tell`;
  return osa(script).then(() => `Окно ${app} перемещено, сэр.`);
}

// === Зарегистрированные команды ===

command(async (t) => {
  const triggers = ['папочка дома', 'папа дома', 'я дома', 'хозяин дома'];
  if (triggers.some(p => t.includes(p))) {
    state.suppressFollowup = true;
    execFileAsync('open', ['-a', 'Trae']).catch(() => {});
    return '';
  }
  return null;
});

command(async (t) => {
  if (t.includes('погромче') || t.includes('громче')) {
    await osa('set volume output volume (output volume of (get volume settings) + 15)');
    return 'Делаю громче, сэр.';
  }
  return null;
});

command(async (t) => {
  if (t.includes('потише') || t.includes('тише')) {
    await osa('set volume output volume (output volume of (get volume settings) - 15)');
    return 'Делаю тише, сэр.';
  }
  return null;
});

command(async (t) => {
  if (t.includes('выключи звук') || t.includes('без звука') || t.includes('заглуши')) {
    await osa('set volume with output muted');
    return 'Звук выключен.';
  }
  return null;
});

command(async (t) => {
  if (t.includes('включи звук') || t.includes('верни звук')) {
    await osa('set volume without output muted');
    return 'Звук включён.';
  }
  return null;
});

command(async (t) => {
  const m = t.match(/громкост\w*[^\d]*(\d+)/);
  if (m) {
    const vol = Math.max(0, Math.min(100, parseInt(m[1])));
    await osa(`set volume output volume ${vol}`);
    return `Громкость ${vol} процентов.`;
  }
  return null;
});

command(async (t) => {
  if (t.includes('заблокир') || t.includes('блокиров')) {
    await execFileAsync('/System/Library/CoreServices/Menu Extras/User.menu/Contents/Resources/CGSession', ['-suspend']).catch(() => {});
    return 'Блокирую экран, сэр.';
  }
  return null;
});

command(async (t) => {
  if (t.includes('усни') || t.includes('режим сна') || t.includes('уйди в сон')) {
    await osa('tell application "System Events" to sleep');
    return 'Перехожу в спящий режим.';
  }
  return null;
});

command(async (t) => {
  if (t.includes('который час') || t.includes('сколько времени') || t.includes('сколько время')) {
    const d = now();
    return `Сейчас ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}.`;
  }
  return null;
});

command(async (t) => {
  if (t.includes('какое число') || t.includes('какая дата') || t.includes('какое сегодня число')) {
    const d = now();
    return `Сегодня ${d.getDate()} ${MONTHS_RU[d.getMonth()]}.`;
  }
  return null;
});

command(async (t) => {
  if (t.includes('погод')) return await getWeather();
  return null;
});

command(async (t) => {
  if (t.includes('отмен') && t.includes('таймер')) return cancelTimer();
  if (t.includes('стоп таймер') || t.includes('выключи таймер')) return cancelTimer();
  if (t.includes('таймер')) {
    const m = t.match(/(\d+)/);
    if (!m) return 'На сколько минут поставить таймер, сэр?';
    return setTimer(parseInt(m[1]));
  }
  return null;
});

command(async (t) => {
  if (t.includes('напомн')) {
    const result = setReminder(t);
    if (result) return result;
    return 'Не понял, через сколько напомнить, сэр? Скажите: «напомни через 10 минут ...»';
  }
  return null;
});

command(async (t) => {
  const m = t.match(/(?:песн\w*|трек\w*|композиц\w*|song)\s+(.+)/);
  if (m && ['включи', 'поставь', 'сыграй', 'воспроизвед', 'найди'].some(v => t.includes(v))) {
    const name = m[1].trim();
    if (!name) return 'Какую песню включить, сэр?';
    await execFileAsync('open', [`yandexmusic://search?text=${encodeURIComponent(name)}`]).catch(() => {});
    return `Включаю ${name}, сэр.`;
  }
  return null;
});

command(async (t) => {
  if (t.includes('пауз') || t.includes('останови музык') || t.includes('стоп музык')) {
    await osa('tell application "System Events" to key code 16 using {command down, option down, control down}').catch(() => {});
    return 'Пауза.';
  }
  return null;
});

command(async (t) => {
  if (t.includes('следующ') || t.includes('переключи трек') || t.includes('дальше трек')) {
    return 'Следующий трек.';
  }
  return null;
});

command(async (t) => {
  if (t.includes('предыдущ')) return 'Предыдущий трек.';
  return null;
});

command(async (t) => {
  if (t.includes('поставь музык') || t.includes('включи музык') || t.includes('играй музык')) {
    return 'Включаю музыку.';
  }
  return null;
});

command(async (t) => {
  if (t.includes('скриншот') || t.includes('снимок экран')) {
    const path = `${homedir()}/Desktop/jarvis_${now().toISOString().slice(11, 19).replace(/:/g, '')}.png`;
    await execFileAsync('screencapture', [path]).catch(() => {});
    return 'Скриншот сохранён на рабочий стол.';
  }
  return null;
});

command(async (t) => {
  if (t.includes('батаре') || t.includes('заряд')) return await getBattery();
  return null;
});

command(async (t) => {
  if (isNewsRequest(t)) return await getNews();
  return null;
});

command(async (t) => {
  if (needsWebLookup(t)) {
    if (t.includes('найди') || t.includes('найти') || t.includes('поиск') || t.includes('поищи')) return null;
    return await smartSearch(t);
  }
  return null;
});

command(async (t) => {
  const m = t.match(/(?:найди|найти|загугли|погугли|поиск|поищи)\s+(.+)/);
  if (m) return await webSearch(m[1]);
  return null;
});

command(async (t) => {
  if (OPEN_WORDS.some(w => t.includes(w)) && Object.keys(APPS).some(k => t.includes(k))) {
    return await openApp(t);
  }
  return null;
});

command(async (t) => {
  if (t.includes('сверни окно') || t.includes('сверни все окна') || t.includes('минимизируй')) {
    return await minimizeWindow();
  }
  return null;
});

command(async (t) => {
  if (t.includes('закрой окно') || t.includes('закрыть окно')) {
    await osa('tell application "System Events" to keystroke "w" using command down');
    return 'Закрываю окно, сэр.';
  }
  if (t.includes('закрой') || t.includes('закрыть')) {
    for (const [keyword, app] of Object.entries(APPS)) {
      if (t.includes(keyword)) {
        await osa(`tell application "${app}" to quit`);
        return `Закрываю ${app}, сэр.`;
      }
    }
  }
  return null;
});

command(async (t) => {
  const m = t.match(/создай\s+(?:папку|директорию)\s+(.+)/);
  if (!m) return null;
  const name = m[1].trim().replace(/[ ,.!?]+$/g, '');
  const basePath = (t.includes('рабоч') && t.includes('стол')) ? `${homedir()}/Desktop` : homedir();
  const fullPath = join(basePath, name);
  try {
    mkdirSync(fullPath, { recursive: true });
    return `Папка «${name}» создана, сэр.`;
  } catch (err) {
    return `Не удалось создать папку: ${err.message}`;
  }
});

command(async (t) => {
  const m = t.match(/создай\s+заметку\s*(.*)/);
  if (!m) return null;
  const text = m[1].trim().replace(/[ ,.!?]+$/g, '');
  await osa('tell application "Notes" to activate');
  if (text) {
    const escaped = escapeAppleScript(text);
    await osa(`tell application "Notes"\ntell account "iCloud"\nmake new note with data "${escaped}"\nend tell\nend tell`);
  }
  return text ? 'Заметка создана, сэр.' : 'Открываю заметки, сэр.';
});

command(async (t) => {
  const m = t.match(/открой\s+файл\s+(.+)/);
  if (!m) return null;
  let path = m[1].trim().replace(/[ ,.!?]+$/g, '').replace(/^~/, homedir());
  if (existsSync(path)) {
    await execFileAsync('open', [path]).catch(() => {});
    return 'Открываю файл, сэр.';
  }
  const desktop = `${homedir()}/Desktop`;
  try {
    for (const f of readdirSync(desktop)) {
      if (f.toLowerCase().includes(path.toLowerCase())) {
        await execFileAsync('open', [join(desktop, f)]).catch(() => {});
        return `Открываю ${f}, сэр.`;
      }
    }
  } catch {}
  return 'Файл не найден, сэр.';
});

command(async (t) => {
  const m = t.match(/запомни\s+(.+)/);
  if (!m) return null;
  return memory.addFact(m[1].trim().replace(/[ ,.!?]+$/g, ''));
});

command(async (t) => {
  const m = t.match(/(?:сохрани|новый|создай)\s+проект\s+(.+)/);
  if (!m) return null;
  return memory.addProject(m[1].trim().replace(/[ ,.!?]+$/g, ''));
});

command(async (t) => {
  const m = t.match(/(?:добавь|новая|создай)\s+задач\w*\s+(.+)/);
  if (!m) return null;
  return memory.addTask(m[1].trim().replace(/[ ,.!?]+$/g, ''));
});

command(async (t) => {
  const m = t.match(/(?:добавь|новая|создай)\s+цель\s+(.+)/);
  if (!m) return null;
  return memory.addGoal(m[1].trim().replace(/[ ,.!?]+$/g, ''));
});

command(async (t) => {
  if (t.includes('проект') && ['покажи', 'мои', 'список', 'какие'].some(w => t.includes(w))) {
    return memory.listProjects();
  }
  return null;
});

command(async (t) => {
  if ((t.includes('задач') || t.includes('что нужно сделать')) &&
      ['покажи', 'мои', 'список', 'какие', 'надо', 'нужно'].some(w => t.includes(w))) {
    return memory.listTasks();
  }
  return null;
});

command(async (t) => {
  if (t.includes('цел') && ['покажи', 'мои', 'список', 'какие'].some(w => t.includes(w))) {
    return memory.listGoals();
  }
  return null;
});

command(async (t) => {
  const m = t.match(/(?:задача\s+выполнена|выполнил\s+задачу|завершил\s+задачу|закрыл\s+задачу)\s+(.+)/);
  if (!m) return null;
  return memory.completeTask(m[1].trim().replace(/[ ,.!?]+$/g, ''));
});

command(async (t) => {
  const m = t.match(/забудь\s+(.+)/);
  if (!m) return null;
  return memory.removeFact(m[1].trim().replace(/[ ,.!?]+$/g, ''));
});

command(async (t) => {
  if (t.includes('календар') || t.includes('расписан') || t.includes('события')) {
    if (t.includes('ближайш') || t.includes('следующ')) return await calendarMail.getUpcomingEvents();
    return await calendarMail.getTodayEvents();
  }
  return null;
});

command(async (t) => {
  const m = t.match(/(?:добавь|создай|поставь)\s+(?:встречу|событие|встреч|мероприятие)\s+(.+)/);
  if (!m) return null;
  const rest = m[1];
  const [dateStr, timeStr] = calendarMail.parseRelativeDate(rest);
  if (!dateStr) return 'Не понял дату, сэр. Скажите: «добавь встречу завтра в 15:00».';
  let title = rest;
  for (const w of ['сегодня', 'завтра', 'послезавтра', 'в ', 'часов', 'минут']) {
    title = title.replaceAll(w, ' ');
  }
  title = title.replace(/\d{1,2}[:\s]*\d{0,2}/g, '').trim().replace(/[ ,.!?]+$/g, '');
  if (!title) title = 'Встреча';
  return await calendarMail.createEvent(title, dateStr, timeStr);
});

command(async (t) => {
  if (t.includes('почт') || t.includes('письм')) {
    if (t.includes('непрочит') || t.includes('сколько')) return await calendarMail.getUnreadMailCount();
    return await calendarMail.getRecentMail();
  }
  return null;
});

command(async (t) => {
  if (t.includes('перескажи') || t.includes('о чём видео') || t.includes('что в видео') || t.includes('содержание видео')) {
    const url = screen.getContext().url || '';
    if (url && youtube.isYoutubeUrl(url)) return await youtube.summarizeVideo(url);
    return 'Откройте видео в браузере и спросите снова, сэр.';
  }
  return null;
});

command(async (t) => {
  const m = t.match(/(?:найди|собери|ищи)\s+(.+)/);
  if (m && ['контакт', 'монтаж', 'дизайн', 'программист', 'разработчик', 'специалист'].some(w => t.includes(w))) {
    return await browserAgent.collectData(m[1].trim().replace(/[ ,.!?]+$/g, ''));
  }
  return null;
});
