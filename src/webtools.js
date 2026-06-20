import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WEB_LOOKUP_TRIGGERS } from './config.js';

const execFileAsync = promisify(execFile);

const QUICK_LINKS = {
  'доллар': 'https://www.google.com/search?q=курс+доллара+сегодня',
  'евро': 'https://www.google.com/search?q=курс+евро+сегодня',
  'биткоин': 'https://www.google.com/search?q=курс+биткоина+сегодня',
  'btc': 'https://www.google.com/search?q=bitcoin+price+today',
  'погода': 'https://yandex.ru/pogoda/yekaterinburg',
  'прогноз': 'https://yandex.ru/pogoda/yekaterinburg',
};

export function needsWebLookup(text) {
  return WEB_LOOKUP_TRIGGERS.some(t => text.includes(t));
}

async function openUrl(url) {
  await execFileAsync('open', [url]).catch(() => {});
}

export async function openBrowserSearch(query) {
  query = query.trim().replace(/[,.!?\s]+$/g, '');
  if (!query) return 'Что найти, сэр?';
  const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
  await openUrl(url);
  return `Ищу: ${query}`;
}

export async function smartSearch(text) {
  const low = text.toLowerCase();

  for (const [keyword, url] of Object.entries(QUICK_LINKS)) {
    if (low.includes(keyword)) {
      await openUrl(url);
      return `Открываю актуальные данные по запросу «${keyword}», сэр.`;
    }
  }

  let query = low;
  for (const w of ['джарвис', 'скажи', 'покажи', 'узнай', 'какой', 'какая', 'сколько', 'найди', 'найти']) {
    query = query.replaceAll(w, '');
  }
  query = query.trim().replace(/[,.!?\s]+$/g, '');
  return openBrowserSearch(query);
}
