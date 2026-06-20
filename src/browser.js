import { chromium } from 'playwright';
import { BROWSER_CDP_URL } from './config.js';

let _browser = null;
let _context = null;

async function getBrowser() {
  if (_browser) return _browser;

  try {
    _browser = await chromium.connectOverCDP(BROWSER_CDP_URL);
    console.log('[browser] Connected via CDP:', BROWSER_CDP_URL);
  } catch {
    try {
      _browser = await chromium.launch({ headless: true });
      console.log('[browser] Launched headless browser');
    } catch (err) {
      console.error('[browser] Failed to launch:', err.message);
      return null;
    }
  }

  _context = _browser.contexts()[0] || await _browser.newContext();
  return _browser;
}

export async function getPage() {
  const browser = await getBrowser();
  if (!browser) return null;
  const pages = _context.pages();
  return pages[0] || await _context.newPage();
}

export async function navigate(url) {
  const page = await getPage();
  if (!page) return 'Браузер недоступен, сэр.';
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
  return `Открываю ${url}, сэр.`;
}

export async function click(selector) {
  const page = await getPage();
  if (!page) return 'Браузер недоступен, сэр.';
  await page.click(selector, { timeout: 5000 });
  return 'Клик выполнен.';
}

export async function type(selector, text) {
  const page = await getPage();
  if (!page) return 'Браузер недоступен, сэр.';
  await page.fill(selector, text, { timeout: 5000 });
  return 'Текст введён.';
}

export async function screenshot() {
  const page = await getPage();
  if (!page) return 'Браузер недоступен, сэр.';
  const path = `/tmp/jarvis_browser_${Date.now()}.png`;
  await page.screenshot({ path });
  return `Скриншот: ${path}`;
}

export async function getText() {
  const page = await getPage();
  if (!page) return 'Браузер недоступен, сэр.';
  return page.innerText('body');
}

export async function getLinks() {
  const page = await getPage();
  if (!page) return 'Браузер недоступен, сэр.';
  const links = await page.evaluate(() =>
    Array.from(document.querySelectorAll('a[href]')).slice(0, 20).map(a => ({
      href: a.href,
      text: a.textContent.trim(),
    }))
  );
  return links.map(l => `${l.text} ::: ${l.href}`).join('\n');
}

export async function scroll(direction = 'down') {
  const page = await getPage();
  if (!page) return 'Браузер недоступен, сэр.';
  const dy = direction === 'down' ? 500 : -500;
  await page.evaluate(d => window.scrollBy(0, d), dy);
  return 'Прокрутка выполнена.';
}

export async function waitFor(selector, timeoutMs = 5000) {
  const page = await getPage();
  if (!page) return 'Браузер недоступен, сэр.';
  await page.waitForSelector(selector, { timeout: timeoutMs });
  return 'Элемент найден.';
}

export async function fillForm(fields) {
  const page = await getPage();
  if (!page) return 'Браузер недоступен, сэр.';
  for (const [selector, value] of Object.entries(fields)) {
    await page.fill(selector, String(value), { timeout: 5000 });
  }
  return 'Форма заполнена.';
}

export async function evaluate(code) {
  const page = await getPage();
  if (!page) return 'Браузер недоступен, сэр.';
  const result = await page.evaluate(code);
  return typeof result === 'string' ? result : JSON.stringify(result);
}

export async function close() {
  if (_browser) {
    try { await _browser.close(); } catch {}
    _browser = null;
    _context = null;
  }
}
