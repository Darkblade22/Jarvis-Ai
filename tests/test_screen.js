import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyUrl } from '../src/screen.js';

describe('screen.classifyUrl', () => {
  it('classifies social media', () => {
    assert.equal(classifyUrl('https://vk.com/feed'), 'социальные сети');
    assert.equal(classifyUrl('https://instagram.com/user'), 'социальные сети');
    assert.equal(classifyUrl('https://twitter.com/post'), 'социальные сети');
    assert.equal(classifyUrl('https://x.com/post'), 'социальные сети');
    assert.equal(classifyUrl('https://t.me/channel'), 'социальные сети');
  });

  it('classifies work tools', () => {
    assert.equal(classifyUrl('https://github.com/repo'), 'рабочий инструмент');
    assert.equal(classifyUrl('https://figma.com/file'), 'рабочий инструмент');
    assert.equal(classifyUrl('https://notion.so/page'), 'рабочий инструмент');
  });

  it('classifies video', () => {
    assert.equal(classifyUrl('https://youtube.com/watch?v=123'), 'видео');
    assert.equal(classifyUrl('https://youtu.be/abc'), 'видео');
  });

  it('classifies news', () => {
    assert.equal(classifyUrl('https://habr.com/ru/articles'), 'новости');
    assert.equal(classifyUrl('https://vc.ru/news'), 'новости');
  });

  it('classifies other', () => {
    assert.equal(classifyUrl('https://example.com'), 'другое');
    assert.equal(classifyUrl('https://google.com/search'), 'другое');
    assert.equal(classifyUrl(''), 'другое');
  });
});
