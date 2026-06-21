import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { addToHistory, getHistory, resetHistory, trimHistory, getCompressedSummary, saveHistory } from '../src/history.js';

describe('history', () => {
  beforeEach(() => {
    resetHistory();
  });

  it('starts empty', () => {
    assert.equal(getHistory().length, 0);
  });

  it('addToHistory adds entries', () => {
    addToHistory('user', 'привет');
    addToHistory('assistant', 'здравствуйте');
    assert.equal(getHistory().length, 2);
    assert.equal(getHistory()[0].role, 'user');
    assert.equal(getHistory()[0].content, 'привет');
  });

  it('resetHistory clears', () => {
    addToHistory('user', 'тест');
    resetHistory();
    assert.equal(getHistory().length, 0);
  });

  it('compressed summary starts empty', () => {
    assert.equal(getCompressedSummary(), '');
  });

  it('trimHistory respects MAX_HISTORY', () => {
    for (let i = 0; i < 30; i++) {
      addToHistory('user', `msg${i}`);
    }
    trimHistory();
    assert.ok(getHistory().length <= 12);
  });

  it('addToHistory does not trim (lets history grow for compression)', () => {
    for (let i = 0; i < 20; i++) addToHistory('user', `m${i}`);
    assert.equal(getHistory().length, 20);
  });

  it('saveHistory bounds history even without LLM (compression best-effort)', async () => {
    const arr = getHistory();
    for (let i = 0; i < 20; i++) addToHistory('user', `m${i}`);
    await saveHistory();
    assert.ok(getHistory().length <= 12);
    // обрезка на месте — ссылка на массив сохраняется
    assert.equal(getHistory(), arr);
  });
});
