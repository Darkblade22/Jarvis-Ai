import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as memory from '../src/memory.js';

describe('memory', () => {
  it('adds and retrieves facts', () => {
    const result = memory.addFact('работаю над проектом Альфа');
    assert.ok(result.includes('Запомнил'));
    const facts = memory.getFacts();
    assert.ok(facts.some(f => f.includes('Альфа')));
  });

  it('does not duplicate facts', () => {
    memory.addFact('уникальный факт тест');
    const before = memory.getFacts().length;
    memory.addFact('уникальный факт тест');
    const after = memory.getFacts().length;
    assert.equal(after, before);
  });

  it('removes facts by substring', () => {
    memory.addFact('временный факт для удаления');
    const result = memory.removeFact('временный факт');
    assert.ok(result.includes('Удалено'));
  });

  it('adds projects', () => {
    const result = memory.addProject('ТестПроект', 'описание');
    assert.ok(result.includes('сохранён') || result.includes('обновлён'));
  });

  it('updates existing project', () => {
    memory.addProject('ОбновляемыйПроект', 'старое');
    const result = memory.addProject('ОбновляемыйПроект', 'новое');
    assert.ok(result.includes('обновлён'));
  });

  it('adds and completes tasks', () => {
    memory.addTask('тестовая задача', 'high');
    const result = memory.completeTask('тестовая задача');
    assert.ok(result.includes('выполненной'));
  });

  it('lists tasks', () => {
    memory.addTask('задача для списка');
    const list = memory.listTasks();
    assert.ok(typeof list === 'string');
  });

  it('adds goals', () => {
    const result = memory.addGoal('выучить TypeScript');
    assert.ok(result.includes('сохранена'));
  });

  it('gets context string', () => {
    memory.addFact('контекст тест факт');
    const ctx = memory.getContextStr();
    assert.ok(typeof ctx === 'string');
  });

  it('returns empty context when no data', () => {
    const ctx = memory.getContextStr();
    assert.ok(typeof ctx === 'string');
  });
});
