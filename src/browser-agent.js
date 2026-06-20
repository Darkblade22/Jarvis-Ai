import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { osa, osaMulti } from './osa.js';
import { now } from './geo.js';
import { MONTHS_RU, DEFAULT_TIMEZONE } from './config.js';
import { escapeJsString, sanitizeSelector, escapeAppleScript } from './sanitize.js';

const execFileAsync = promisify(execFile);

export async function getActiveBrowser() {
  const script = 'tell application "System Events" to name of first process whose frontmost is true';
  const app = await osa(script);
  if (app === 'Safari') return 'Safari';
  if (app === 'Google Chrome') return 'Google Chrome';
  return null;
}

export async function getCurrentUrl() {
  const browser = await getActiveBrowser();
  if (browser === 'Safari') {
    return osa('URL of front document of application "Safari"');
  }
  if (browser === 'Google Chrome') {
    return osa('URL of active tab of front window of application "Google Chrome"');
  }
  return '';
}

export async function getCurrentTitle() {
  const browser = await getActiveBrowser();
  if (browser === 'Safari') {
    return osa('name of front document of application "Safari"');
  }
  if (browser === 'Google Chrome') {
    return osa('title of active tab of front window of application "Google Chrome"');
  }
  return '';
}

export async function openUrl(url) {
  await execFileAsync('open', [url]).catch(() => {});
}

export async function searchGoogle(query) {
  const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
  await openUrl(url);
  return `Ищу: ${query}`;
}

export async function executeJs(jsCode, browser = null) {
  browser = browser || await getActiveBrowser();
  if (!browser) return '';
  const escaped = escapeAppleScript(jsCode);
  if (browser === 'Safari') {
    return osa(`tell application "Safari" to do JavaScript "${escaped}" in front document`);
  }
  if (browser === 'Google Chrome') {
    return osa(`tell application "Google Chrome" to execute front window's active tab javascript "${escaped}"`);
  }
  return '';
}

export async function getPageText() {
  return executeJs('document.body.innerText.substring(0,3000)');
}

export async function getPageLinks() {
  const js = `
    Array.from(document.querySelectorAll('a[href]')).slice(0,20)
      .map(a => (a.href || '') + ' | ' + (a.textContent || '').trim())
      .join('\\n')
  `;
  return executeJs(js);
}

export async function getPageContacts() {
  const text = await getPageText();
  const emails = [...new Set(text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || [])].slice(0, 10);
  const phoneRe = /(?:\+7|8)[\s(]?\d{3}[)\s]?\d{3}[\s-]?\d{2}[\s-]?\d{2}/g;
  const phones = [...new Set(text.match(phoneRe) || [])].slice(0, 10);
  return `Emails: ${emails.join(', ') || 'не найдены'}. Телефоны: ${phones.join(', ') || 'не найдены'}.`;
}

export async function fillFormField(selector, value) {
  const sel = sanitizeSelector(selector);
  const val = escapeJsString(value);
  const js = `
    var el = document.querySelector('${escapeJsString(sel)}');
    if (el) { el.value = '${val}'; el.dispatchEvent(new Event('input')); }
  `;
  await executeJs(js);
  return 'Поле заполнено.';
}

export async function clickElement(selector) {
  const sel = escapeJsString(sanitizeSelector(selector));
  await executeJs(`document.querySelector('${sel}')?.click()`);
  return 'Клик выполнен.';
}

export async function scrollPage(direction = 'down') {
  const dy = direction === 'down' ? 500 : -500;
  await executeJs(`window.scrollBy(0, ${dy})`);
  return 'Прокрутка выполнена.';
}

export async function collectData(query, maxItems = 20) {
  await searchGoogle(query);
  await new Promise(r => setTimeout(r, 3000));
  const js = `
    Array.from(document.querySelectorAll('h3')).slice(0,${maxItems})
      .map(h3 => {
        var a = h3.closest('a');
        return (h3.textContent || '') + ' ::: ' + (a ? a.href : '');
      })
      .join('\\n')
  `;
  const result = await executeJs(js);
  if (!result) return 'Ничего не нашёл, сэр.';
  const lines = result.split('\n').filter(l => l.trim());
  return `Нашёл ${lines.length} результатов, сэр:\n` + lines.join('\n');
}
