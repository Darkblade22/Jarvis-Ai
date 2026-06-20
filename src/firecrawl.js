import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Readability } from '@mozilla/readability';
import TurndownService from 'turndown';
import { JSDOM } from 'jsdom';

const execFileAsync = promisify(execFile);

const turndown = new TurndownService({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
});

export async function fetchPage(url) {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': 'Jarvis/2.0 (macOS; Voice Assistant)' },
      redirect: 'follow',
    });
    if (!res.ok) return null;
    const html = await res.text();
    return html;
  } catch (err) {
    console.error('[firecrawl] fetch error:', err.message);
    return null;
  }
}

export async function readPage(url) {
  const html = await fetchPage(url);
  if (!html) return { error: 'Не удалось загрузить страницу', url };

  try {
    const dom = new JSDOM(html, { url });
    const reader = new Readability(dom.window.document);
    const article = reader.parse();

    if (!article) {
      return {
        url,
        title: dom.window.document.title || '',
        content: dom.window.document.body?.textContent?.slice(0, 3000) || '',
        markdown: dom.window.document.body?.textContent?.slice(0, 3000) || '',
      };
    }

    const markdown = turndown.turndown(article.content || '');

    return {
      url,
      title: article.title || '',
      content: article.textContent?.slice(0, 5000) || '',
      markdown: markdown.slice(0, 5000),
      excerpt: article.excerpt || '',
      length: article.length || 0,
    };
  } catch (err) {
    console.error('[firecrawl] parse error:', err.message);
    return { error: err.message, url };
  }
}

export async function readPageMarkdown(url) {
  const page = await readPage(url);
  return page.markdown || page.content || page.error || '';
}

export async function extractLinks(url) {
  const html = await fetchPage(url);
  if (!html) return [];

  try {
    const dom = new JSDOM(html, { url });
    const links = Array.from(dom.window.document.querySelectorAll('a[href]'))
      .slice(0, 30)
      .map(a => ({
        href: a.href,
        text: a.textContent.trim().slice(0, 100),
      }))
      .filter(l => l.href && l.href.startsWith('http'));
    return links;
  } catch {
    return [];
  }
}

export async function batchRead(urls, maxPages = 5) {
  const results = [];
  for (const url of urls.slice(0, maxPages)) {
    const page = await readPage(url);
    results.push(page);
  }
  return results;
}
