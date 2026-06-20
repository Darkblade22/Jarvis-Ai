import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { stripThink } from '../src/llm.js';

describe('llm.stripThink', () => {
  it('passes through text without think blocks', () => {
    assert.equal(stripThink('Привет, сэр.'), 'Привет, сэр.');
  });

  it('removes think blocks (open format)', () => {
    const input = 'Some thinking here</think>Actual response';
    assert.equal(stripThink(input), 'Actual response');
  });

  it('removes think blocks (closed format)', () => {
    const input = '<think>reasoning here</think>Final answer';
    assert.equal(stripThink(input), 'Final answer');
  });

  it('handles empty string', () => {
    assert.equal(stripThink(''), '');
  });
});
