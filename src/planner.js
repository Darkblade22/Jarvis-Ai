// Планировщик недели: планы по дням + напоминания о времени + анализ Джарвиса.
// Данные хранятся в memory/planner.json. Время — локальное (через geo.now()).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { PLANNER_FILE, MEMORY_DIR, SYSTEM_PROMPT } from './config.js';
import { now } from './geo.js';
import { chat, stripThink } from './llm.js';

const WEEKDAYS_RU = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];

let _data = { items: [] };
let _interval = null;

// === Хранилище ===

function load() {
  try {
    if (existsSync(PLANNER_FILE)) {
      const parsed = JSON.parse(readFileSync(PLANNER_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.items)) _data = parsed;
    }
  } catch { _data = { items: [] }; }
}

function save() {
  try {
    mkdirSync(MEMORY_DIR, { recursive: true });
    writeFileSync(PLANNER_FILE, JSON.stringify(_data, null, 2), 'utf8');
  } catch {}
}

// === Хелперы дат ===

function dateStr(d) {
  // YYYY-MM-DD в локальной зоне (d уже локальный из geo.now()).
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Понедельник недели, содержащей дату d.
function mondayOf(d) {
  const copy = new Date(d);
  const dow = (copy.getDay() + 6) % 7; // 0 = понедельник
  copy.setDate(copy.getDate() - dow);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function isValidTime(t) {
  return typeof t === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(t);
}

function isValidDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

// === CRUD ===

export function addItem({ date, time, title }) {
  if (!isValidDate(date)) throw new Error('bad date');
  if (!title || !String(title).trim()) throw new Error('empty title');
  const item = {
    id: randomBytes(8).toString('hex'),
    date,
    time: isValidTime(time) ? time : null,
    title: String(title).trim().slice(0, 300),
    done: false,
    notified: false,
  };
  _data.items.push(item);
  save();
  return item;
}

export function updateItem(id, patch = {}) {
  const item = _data.items.find(i => i.id === id);
  if (!item) return null;
  if (typeof patch.title === 'string' && patch.title.trim()) item.title = patch.title.trim().slice(0, 300);
  if (patch.date !== undefined && isValidDate(patch.date)) item.date = patch.date;
  if (patch.time !== undefined) {
    item.time = isValidTime(patch.time) ? patch.time : null;
    item.notified = false; // изменили время — напомним заново
  }
  if (typeof patch.done === 'boolean') item.done = patch.done;
  save();
  return item;
}

export function removeItem(id) {
  const before = _data.items.length;
  _data.items = _data.items.filter(i => i.id !== id);
  if (_data.items.length !== before) { save(); return true; }
  return false;
}

// Неделя (Пн–Вс), содержащая offsetWeeks от текущей (0 — текущая).
export function getWeek(offsetWeeks = 0) {
  const base = mondayOf(now());
  base.setDate(base.getDate() + offsetWeeks * 7);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    const ds = dateStr(d);
    const items = _data.items
      .filter(it => it.date === ds)
      .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    days.push({
      date: ds,
      weekday: WEEKDAYS_RU[d.getDay()],
      isToday: ds === dateStr(now()),
      items,
    });
  }
  return { start: dateStr(base), offset: offsetWeeks, days };
}

// === Напоминания ===

export async function checkReminders(speakFn, broadcastFn) {
  const d = now();
  const today = dateStr(d);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const cur = `${hh}:${mm}`;

  for (const item of _data.items) {
    if (item.done || item.notified || !item.time) continue;
    if (item.date !== today) continue;
    // Срабатываем, когда наступило (или чуть прошло) назначенное время.
    if (item.time <= cur) {
      item.notified = true;
      save();
      const text = `Сэр, напоминаю: ${item.title}. Время — ${item.time}.`;
      if (typeof speakFn === 'function') { try { await speakFn(text); } catch {} }
      if (typeof broadcastFn === 'function') {
        broadcastFn({ type: 'planner_reminder', id: item.id, title: item.title, time: item.time, text });
      }
    }
  }
}

export function startReminderCheck(speakFn, broadcastFn) {
  if (_interval) return;
  load();
  _interval = setInterval(() => { checkReminders(speakFn, broadcastFn).catch(() => {}); }, 30000);
  _interval.unref?.();
}

export function stopReminderCheck() {
  if (_interval) { clearInterval(_interval); _interval = null; }
}

// === Анализ недели Джарвисом ===

export async function analyze(offsetWeeks = 0) {
  const week = getWeek(offsetWeeks);
  const lines = [];
  for (const day of week.days) {
    if (!day.items.length) {
      lines.push(`${day.weekday} (${day.date}): пусто`);
    } else {
      const parts = day.items.map(it =>
        `${it.time ? it.time + ' — ' : ''}${it.title}${it.done ? ' [выполнено]' : ''}`);
      lines.push(`${day.weekday} (${day.date}): ${parts.join('; ')}`);
    }
  }
  const planText = lines.join('\n');

  const total = week.days.reduce((n, d) => n + d.items.length, 0);
  if (total === 0) {
    return 'Сэр, на эту неделю планов пока нет. Добавьте задачи — и я их разберу.';
  }

  const sys = SYSTEM_PROMPT +
    ' Ты анализируешь недельное расписание пользователя. Дай краткий разбор на русском (5–8 предложений): ' +
    'отметь перегруженные и пустые дни, возможные накладки по времени, баланс работы и отдыха, ' +
    'и 2–3 конкретные рекомендации. Без воды, по делу, в своём стиле — обращайся «сэр».';

  const messages = [
    { role: 'system', content: sys },
    { role: 'user', content: `Вот моё расписание на неделю:\n${planText}\n\nПроанализируй его.` },
  ];

  try {
    const data = await chat(messages, { temperature: 0.6 });
    const content = data?.message?.content || '';
    const answer = stripThink(content).trim();
    return answer || 'Сэр, не удалось проанализировать расписание.';
  } catch {
    return 'Сэр, анализ временно недоступен — проверьте, запущена ли Ollama.';
  }
}
