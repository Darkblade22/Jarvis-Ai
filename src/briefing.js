import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { now } from './geo.js';
import { BRIEFING_FILE, WORKLOG_FILE, BRIEFING_MORNING_HOUR, BRIEFING_EVENING_HOUR, MEMORY_DIR, MONTHS_RU } from './config.js';
import * as screen from './screen.js';
import * as memory from './memory.js';
import { getNews } from './news.js';
import { weather as getWeather } from './geo.js';
import * as calendarMail from './calendar-mail.js';

let _workLog = {};
let _trackingInterval = null;
let _briefingInterval = null;

function loadWorkLog() {
  try {
    if (existsSync(WORKLOG_FILE)) {
      _workLog = JSON.parse(readFileSync(WORKLOG_FILE, 'utf8'));
    }
  } catch { _workLog = {}; }
}

function saveWorkLog() {
  try {
    mkdirSync(MEMORY_DIR, { recursive: true });
    writeFileSync(WORKLOG_FILE, JSON.stringify(_workLog, null, 2), 'utf8');
  } catch {}
}

function todayStr() {
  return now().toISOString().slice(0, 10);
}

export function startTracking() {
  if (_trackingInterval) return;
  loadWorkLog();
  _trackingInterval = setInterval(() => {
    const today = todayStr();
    if (!_workLog[today]) _workLog[today] = {};
    const ctx = screen.getContext();
    const category = ctx.category || 'другое';
    _workLog[today][category] = (_workLog[today][category] || 0) + 1;
    saveWorkLog();
  }, 60000);
  _trackingInterval.unref?.();
}

export function stopTracking() {
  if (_trackingInterval) {
    clearInterval(_trackingInterval);
    _trackingInterval = null;
  }
}

function loadBriefingState() {
  try {
    if (existsSync(BRIEFING_FILE)) return JSON.parse(readFileSync(BRIEFING_FILE, 'utf8'));
  } catch {}
  return {};
}

function saveBriefingState(state) {
  try {
    mkdirSync(MEMORY_DIR, { recursive: true });
    writeFileSync(BRIEFING_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {}
}

export async function morningBriefing(speakFn) {
  const d = now();
  const today = todayStr();
  const state = loadBriefingState();
  if (state.morning === today) return;

  const parts = [];
  parts.push(`Доброе утро, сэр. Сегодня ${d.getDate()} ${MONTHS_RU[d.getMonth()]}.`);

  const weather = await getWeather();
  if (!weather.includes('Не удалось')) parts.push(weather);

  const news = await getNews(true);
  if (!news.includes('Не удалось')) parts.push(news);

  const tasks = memory.getTasks('open');
  if (tasks.length) {
    parts.push(`У вас ${tasks.length} открытых задач: ${tasks.slice(0, 5).map(t => t.text).join(', ')}`);
  }

  const goals = memory.getGoals('active');
  if (goals.length) {
    parts.push(`Цели на сегодня: ${goals.slice(0, 3).map(g => g.text).join('; ')}`);
  }

  try {
    const events = await calendarMail.getTodayEvents();
    if (!events.includes('нет событий')) parts.push(events);
  } catch {}

  try {
    const mail = await calendarMail.getUnreadMailCount();
    if (!mail.toLowerCase().includes('нет')) parts.push(mail);
  } catch {}

  parts.push('Желаю продуктивного дня, сэр.');

  const text = parts.join(' ');
  if (speakFn) await speakFn(text);
  console.log('[briefing] Morning briefing delivered');

  state.morning = today;
  saveBriefingState(state);
}

export async function eveningAudit(speakFn) {
  const d = now();
  const today = todayStr();
  const state = loadBriefingState();
  if (state.evening === today) return;

  loadWorkLog();
  const todayLog = _workLog[today] || {};

  if (!Object.keys(todayLog).length) {
    if (speakFn) await speakFn('Сэр, не удалось собрать статистику за сегодня. Спокойной ночи.');
    state.evening = today;
    saveBriefingState(state);
    return;
  }

  const parts = [];
  const totalMin = Object.values(todayLog).reduce((a, b) => a + b, 0);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  parts.push(hours > 0
    ? `Сэр, сегодня вы работали ${hours} часов ${mins} минут.`
    : `Сэр, сегодня вы работали ${mins} минут.`);

  const CATEGORY_LABELS = {
    'код': 'написание кода', 'дизайн': 'работа над дизайном',
    'браузер': 'работа в браузере', 'общение': 'общение в мессенджерах',
    'музыка': 'прослушивание музыки', 'документы': 'работу с документами',
    'видео': 'просмотр видео', 'другое': 'прочие задачи',
  };

  const sorted = Object.entries(todayLog).sort((a, b) => b[1] - a[1]);
  if (sorted.length) {
    const [topCat, topMin] = sorted[0];
    const label = CATEGORY_LABELS[topCat] || topCat;
    const h = Math.floor(topMin / 60);
    const m = topMin % 60;
    const timeStr = h > 0 ? `${h} ч ${m} мин` : `${m} мин`;
    parts.push(`Основное время — ${label}: ${timeStr}.`);
  }

  const doneTasks = memory.getTasks('done');
  if (doneTasks.length) parts.push(`Выполнено задач: ${doneTasks.length}.`);

  const openTasks = memory.getTasks('open');
  if (openTasks.length) parts.push(`Осталось задач: ${openTasks.length}.`);

  const distractCats = ['общение', 'видео', 'музыка'];
  const distractMin = distractCats.reduce((sum, c) => sum + (todayLog[c] || 0), 0);
  if (distractMin > 30) {
    const dh = Math.floor(distractMin / 60);
    const dm = distractMin % 60;
    const timeStr = dh > 0 ? `${dh} ч ${dm} мин` : `${dm} мин`;
    parts.push(`На отвлекающие занятия потрачено ${timeStr}.`);
  }

  parts.push('Хорошей ночи, сэр.');

  const text = parts.join(' ');
  if (speakFn) await speakFn(text);
  console.log('[briefing] Evening audit delivered');

  state.evening = today;
  saveBriefingState(state);
}

export async function checkBriefings(speakFn) {
  const d = now();
  const today = todayStr();
  const state = loadBriefingState();

  if (d.getHours() >= BRIEFING_MORNING_HOUR && state.morning !== today) {
    await morningBriefing(speakFn);
  }

  if (d.getHours() >= BRIEFING_EVENING_HOUR && state.evening !== today) {
    await eveningAudit(speakFn);
  }
}

export function startBriefingCheck(speakFn) {
  if (_briefingInterval) return;
  checkBriefings(speakFn);
  _briefingInterval = setInterval(() => checkBriefings(speakFn), 60000);
  _briefingInterval.unref?.();
}

export function stopBriefingCheck() {
  if (_briefingInterval) {
    clearInterval(_briefingInterval);
    _briefingInterval = null;
  }
}
