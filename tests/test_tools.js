import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getToolCount, getToolNames, getRelevantTools, TOOLS } from '../src/tools.js';

describe('tools', () => {
  it('has 62 tools', () => {
    assert.equal(getToolCount(), 62);
  });

  it('all tool names are unique', () => {
    const names = getToolNames();
    assert.equal(new Set(names).size, names.length);
  });

  it('includes existing tools', () => {
    const names = getToolNames();
    assert.ok(names.includes('open_app'));
    assert.ok(names.includes('set_timer'));
    assert.ok(names.includes('run_shell'));
    assert.ok(names.includes('remember_fact'));
    assert.ok(names.includes('get_calendar_events'));
  });

  it('includes new browser tools', () => {
    const names = getToolNames();
    assert.ok(names.includes('browser_navigate'));
    assert.ok(names.includes('browser_click'));
    assert.ok(names.includes('browser_evaluate'));
  });

  it('includes new vision tools', () => {
    const names = getToolNames();
    assert.ok(names.includes('analyze_screenshot'));
    assert.ok(names.includes('ocr_text'));
  });

  it('includes new code-agent tools', () => {
    const names = getToolNames();
    assert.ok(names.includes('read_code'));
    assert.ok(names.includes('edit_code'));
    assert.ok(names.includes('git_status'));
  });

  it('includes new memory tools', () => {
    const names = getToolNames();
    assert.ok(names.includes('search_memory'));
    assert.ok(names.includes('forget_topic'));
  });

  it('includes new autopilot tools', () => {
    const names = getToolNames();
    assert.ok(names.includes('start_autopilot'));
    assert.ok(names.includes('get_autopilot_status'));
  });

  it('includes send_email', () => {
    const names = getToolNames();
    assert.ok(names.includes('send_email'));
  });

  it('selects relevant tools for timer query', () => {
    const tools = getRelevantTools('поставь таймер на 5 минут');
    const names = tools.map(t => t.function.name);
    assert.ok(names.includes('set_timer'));
    assert.ok(names.length <= 30);
  });

  it('selects relevant tools for browser query', () => {
    const tools = getRelevantTools('открой сайт и кликни кнопку');
    const names = tools.map(t => t.function.name);
    assert.ok(names.includes('browser_navigate'));
    assert.ok(names.includes('browser_click'));
  });

  it('selects relevant tools for code query', () => {
    const tools = getRelevantTools('покажи git status');
    const names = tools.map(t => t.function.name);
    assert.ok(names.includes('git_status'));
  });

  it('always includes base tools', () => {
    const tools = getRelevantTools('любой запрос');
    const names = tools.map(t => t.function.name);
    assert.ok(names.includes('open_app'));
    assert.ok(names.includes('get_time'));
    assert.ok(names.includes('run_shell'));
  });

  it('tool schemas have required fields', () => {
    for (const tool of TOOLS) {
      assert.ok(tool.type === 'function');
      assert.ok(tool.function.name);
      assert.ok(tool.function.description);
      assert.ok(tool.function.parameters);
    }
  });
});
