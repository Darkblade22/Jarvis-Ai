import { DEFAULT_CITY, DEFAULT_TIMEZONE, WEATHER_CITY } from './config.js';

let _dtf = null;

function getDTF() {
  if (!_dtf) {
    _dtf = new Intl.DateTimeFormat('ru-RU', {
      timeZone: DEFAULT_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  return _dtf;
}

export function now() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: DEFAULT_TIMEZONE }));
}

export function nowStr(fmt = '%H:%M') {
  const d = now();
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  if (fmt === '%H:%M') return `${h}:${m}`;
  return getDTF().format(d);
}

export async function detectCity() {
  try {
    const res = await fetch('https://ipapi.co/json/', { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const data = await res.json();
      if (data.city) return data.city;
    }
  } catch { /* fallback */ }
  return DEFAULT_CITY;
}

export async function getCity() {
  if (WEATHER_CITY) return WEATHER_CITY;
  return detectCity();
}

export async function weather(city = null) {
  city = city || await getCity();
  try {
    const url = `https://wttr.in/${encodeURIComponent(city)}?format=%t,+%C&lang=ru`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const text = await res.text();
      if (text && !text.includes('Unknown')) {
        return `Сейчас за окном ${text.trim()}`;
      }
    }
  } catch { /* fallback */ }
  return 'Не удалось получить погоду, сэр.';
}

export function isEvening() {
  return now().getHours() >= 21;
}

export function isNight() {
  const h = now().getHours();
  return h >= 23 || h < 6;
}

export function isMorning() {
  const h = now().getHours();
  return h >= 6 && h < 12;
}
