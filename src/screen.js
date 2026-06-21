import { osa } from './osa.js';
import { SCREEN_CHECK_SEC, SCREEN_CONTEXT_CATEGORIES } from './config.js';

let _current = { app: '', category: '', title: '', url: '' };
let _interval = null;
// Опрос экрана через osascript дорог по батарее. Паузим, пока нет UI-клиентов
// (когда окно закрыто/свёрнуто). getContext() при этом возвращает последнее значение.
let _paused = true;

export function setPaused(v) {
  _paused = !!v;
  if (!_paused) update(); // мгновенно обновить при возобновлении
}

const SOCIAL_DOMAINS = ['vk.com', 'instagram.com', 'twitter.com', 'x.com', 'facebook.com', 'tiktok.com', 't.me'];
const WORK_DOMAINS = ['github.com', 'figma.com', 'notion.so', 'gitlab.com', 'Linear.app', 'jira.com'];
const VIDEO_DOMAINS = ['youtube.com', 'youtu.be', 'vimeo.com'];
const NEWS_DOMAINS = ['habr.com', 'vc.ru', '3dnews.ru'];

async function getActiveApp() {
  return osa('tell application "System Events" to name of first process whose frontmost is true');
}

async function getActiveWindowTitle(app) {
  if (!app) return '';
  try {
    const script = `tell application "System Events" to tell process "${app}" to get title of front window`;
    return await osa(script);
  } catch {
    return '';
  }
}

async function getBrowserUrl(app) {
  if (app === 'Safari') {
    return osa('URL of front document of application "Safari"');
  }
  if (app === 'Google Chrome') {
    return osa('URL of active tab of front window of application "Google Chrome"');
  }
  return '';
}

function categorize(app) {
  for (const [category, apps] of Object.entries(SCREEN_CONTEXT_CATEGORIES)) {
    if (apps.some(a => app.includes(a))) return category;
  }
  return 'другое';
}

async function update() {
  if (_paused) return;
  try {
    const app = await getActiveApp();
    const title = await getActiveWindowTitle(app);
    const url = await getBrowserUrl(app);
    const category = app ? categorize(app) : '';
    _current = { app, category, title, url };
  } catch { /* keep previous */ }
}

export function start() {
  if (_interval) return;
  update();
  _interval = setInterval(update, SCREEN_CHECK_SEC * 1000);
}

export function stop() {
  if (_interval) {
    clearInterval(_interval);
    _interval = null;
  }
}

export function getContext() {
  return { ..._current };
}

export function getContextStr() {
  const ctx = _current;
  if (!ctx.app) return '';
  const parts = [`Контекст экрана — активное приложение: ${ctx.app}`];
  if (ctx.category) parts.push(`категория: ${ctx.category}`);
  if (ctx.url) parts.push(`сайт: ${ctx.url}`);
  if (ctx.title) parts.push(`заголовок: ${ctx.title}`);
  return parts.join(', ') + '.';
}

export function classifyUrl(url) {
  if (!url) return 'другое';
  const low = url.toLowerCase();
  if (SOCIAL_DOMAINS.some(d => low.includes(d))) return 'социальные сети';
  if (WORK_DOMAINS.some(d => low.includes(d))) return 'рабочий инструмент';
  if (VIDEO_DOMAINS.some(d => low.includes(d))) return 'видео';
  if (NEWS_DOMAINS.some(d => low.includes(d))) return 'новости';
  return 'другое';
}

export function isSocialMedia() {
  return classifyUrl(_current.url) === 'социальные сети';
}

export function isWorkSite() {
  return classifyUrl(_current.url) === 'рабочий инструмент';
}

export function isWorkingOnCode() {
  return _current.category === 'код';
}

export function isInBrowser() {
  return _current.category === 'браузер';
}

export function isWatchingVideo() {
  return _current.category === 'видео';
}

export function isInCommunication() {
  return _current.category === 'общение';
}
