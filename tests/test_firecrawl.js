import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as firecrawl from '../src/firecrawl.js';

describe('firecrawl', () => {
  it('reads a real web page', async () => {
    const page = await firecrawl.readPage('https://example.com');
    assert.ok(page.title);
    assert.ok(page.content);
    assert.ok(page.content.length > 0);
  });

  it('extracts links from a page', async () => {
    const links = await firecrawl.extractLinks('https://example.com');
    assert.ok(Array.isArray(links));
  });

  it('returns markdown for a page', async () => {
    const md = await firecrawl.readPageMarkdown('https://example.com');
    assert.ok(typeof md === 'string');
  });
});
