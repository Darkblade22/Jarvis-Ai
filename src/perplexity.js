import { generate } from './llm.js';
import * as firecrawl from './firecrawl.js';

export async function webSearch(query, maxResults = 5) {
  // Use Google search URL parsing or SearXNG if available
  const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
  const links = await firecrawl.extractLinks(searchUrl);

  // Filter to non-google links
  const externalLinks = links.filter(l =>
    !l.href.includes('google.com') &&
    !l.href.includes('googleapis.com') &&
    l.text.length > 5
  ).slice(0, maxResults);

  return externalLinks;
}

export async function searchAndSummarize(query, maxPages = 3) {
  const results = await webSearch(query, 5);
  if (!results.length) {
    return 'Ничего не нашёл по этому запросу, сэр.';
  }

  // Read top results
  const pages = await firecrawl.batchRead(
    results.map(r => r.href),
    maxPages
  );

  // Build context from pages
  const context = pages
    .filter(p => !p.error && p.markdown)
    .map((p, i) => `### Источник ${i + 1}: ${p.title}\n${p.markdown.slice(0, 1500)}`)
    .join('\n\n');

  if (!context) {
    return 'Страницы не загрузились, сэр. Вот что нашёл: ' +
      results.map((r, i) => `${i + 1}. ${r.text} — ${r.href}`).join('. ');
  }

  // LLM summarization
  const summary = await generate(
    `На основе этих источников ответь на вопрос: "${query}"\n\n${context}\n\nОтветь кратко на русском (2-4 предложения).`,
    'Ты — поисковый ассистент. Отвечай кратко на русском, используя только информацию из источников.',
    { numPredict: 200, temperature: 0.3 }
  );

  return summary || 'Не удалось обработать результаты поиска, сэр.';
}

export async function research(query) {
  return searchAndSummarize(query, 5);
}
