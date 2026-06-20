import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  NEWS_BLOCKLIST, NEWS_CACHE_SEC, NEWS_KEYWORDS,
  NEWS_MAX_ITEMS, NEWS_RSS_FEEDS,
} from './config.js';

const execFileAsync = promisify(execFile);
let _cache = { time: 0, text: '' };

function isRelevant(title) {
  const low = title.toLowerCase();
  if (NEWS_BLOCKLIST.some(bl => low.includes(bl))) return false;
  if (NEWS_KEYWORDS.some(kw => low.includes(kw))) return true;
  return false;
}

async function fetchFeed(url) {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': 'Jarvis/2.0' },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const titles = [];
    const itemRe = /<item[\s\S]*?<\/item>/gi;
    const titleRe = /<title[^>]*>([\s\S]*?)<\/title>/i;
    let match;
    while ((match = itemRe.exec(xml)) !== null) {
      const tm = titleRe.exec(match[0]);
      if (tm) {
        const title = tm[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
        if (title && isRelevant(title)) titles.push(title);
      }
    }
    return titles;
  } catch {
    return [];
  }
}

export async function getNews(force = false, personalized = false) {
  const now = Date.now() / 1000;
  if (!force && _cache.text && now - _cache.time < NEWS_CACHE_SEC) {
    return _cache.text;
  }

  const allTitles = [];
  for (const [url, category] of NEWS_RSS_FEEDS) {
    const titles = (await fetchFeed(url)).slice(0, 4);
    for (const t of titles) allTitles.push([t, category]);
  }

  if (!allTitles.length) {
    _cache.time = now;
    _cache.text = 'Не удалось получить новости, сэр. Проверьте подключение к интернету.';
    return _cache.text;
  }

  const lines = allTitles.slice(0, NEWS_MAX_ITEMS).map(([title], i) => `${i + 1}. ${title}`);
  _cache.time = now;
  _cache.text = 'Последние новости, сэр. ' + lines.join('. ') + '.';
  return _cache.text;
}

export function isNewsRequest(text) {
  const triggers = ['новости', 'что нового', 'что произошло', 'последние новости', 'событи', 'что случилось'];
  return triggers.some(t => text.includes(t));
}
