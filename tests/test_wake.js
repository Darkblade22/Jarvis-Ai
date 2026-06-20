import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasWake, stripWakeWord } from '../src/audio.js';

describe('audio.hasWake', () => {
  it('detects exact "джарвис"', () => {
    assert.ok(hasWake('джарвис открой сафари'));
  });

  it('detects "jarvis" in English', () => {
    assert.ok(hasWake('jarvis open safari'));
  });

  it('detects misspellings', () => {
    assert.ok(hasWake('джарвес помоги'));
    assert.ok(hasWake('жарвис что делаешь'));
    assert.ok(hasWake('чарвис время'));
  });

  it('detects fuzzy regex', () => {
    assert.ok(hasWake('джарвиз'));
    assert.ok(hasWake('джарвос'));
  });

  it('does not trigger on random words', () => {
    assert.equal(hasWake('привет как дела'), false);
    assert.equal(hasWake('открой браузер'), false);
    assert.equal(hasWake('какая погода'), false);
  });

  it('does not trigger on song lyrics', () => {
    assert.equal(hasWake('любовь и боль в моей душе'), false);
  });
});

describe('audio.stripWakeWord', () => {
  it('removes "джарвис" prefix', () => {
    assert.equal(stripWakeWord('джарвис открой сафари'), 'открой сафари');
  });

  it('removes misspelled wake word', () => {
    assert.equal(stripWakeWord('джарвес поставь таймер'), 'поставь таймер');
  });

  it('handles only wake word', () => {
    assert.equal(stripWakeWord('джарвис'), '');
  });

  it('removes junk lead words', () => {
    const result = stripWakeWord('э джарвис время');
    assert.equal(result, 'время');
  });

  it('preserves command without wake word', () => {
    assert.equal(stripWakeWord('открой сафари'), 'открой сафари');
  });
});
