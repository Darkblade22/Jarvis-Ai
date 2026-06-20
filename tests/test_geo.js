import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { now, nowStr, isMorning, isEvening, isNight } from '../src/geo.js';

describe('geo', () => {
  it('now() returns a Date', () => {
    const d = now();
    assert.ok(d instanceof Date);
  });

  it('nowStr returns HH:MM format', () => {
    const s = nowStr();
    assert.match(s, /^\d{2}:\d{2}$/);
  });

  it('isMorning/isEvening/isNight return booleans', () => {
    assert.equal(typeof isMorning(), 'boolean');
    assert.equal(typeof isEvening(), 'boolean');
    assert.equal(typeof isNight(), 'boolean');
  });

  it('time is in correct timezone (UTC+5)', () => {
    const d = now();
    const utcHour = new Date().getUTCHours();
    const localHour = d.getHours();
    const diff = ((localHour - utcHour) + 24) % 24;
    assert.ok(diff === 5 || diff === 19, `expected UTC+5, got diff=${diff}`);
  });
});
