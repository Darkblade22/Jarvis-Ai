import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getProactiveAdvice, getTip, shouldOfferTip } from '../src/assistant.js';

describe('assistant', () => {
  it('returns tip string', () => {
    const tip = getTip();
    assert.ok(typeof tip === 'string');
    assert.ok(tip.includes('Сэр'));
  });

  it('returns proactive advice for productivity', () => {
    const advice = getProactiveAdvice('как повысить продуктивность');
    assert.ok(advice);
    assert.ok(advice.includes('Pomodoro'));
  });

  it('returns proactive advice for sport', () => {
    const advice = getProactiveAdvice('расскажи про спорт');
    assert.ok(advice);
    assert.ok(advice.includes('тренировка'));
  });

  it('returns null for unrelated query', () => {
    const advice = getProactiveAdvice('открой сафари');
    assert.equal(advice, null);
  });

  it('shouldOfferTip throttles', () => {
    const first = shouldOfferTip();
    const second = shouldOfferTip();
    assert.ok(first === true);
    assert.ok(second === false);
  });
});
