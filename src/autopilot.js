import { generate } from './llm.js';
import { execute, TOOLS } from './tools.js';
import { getRelevantTools } from './tools.js';
import { state } from './state.js';

let _active = false;
let _goal = '';
let _tasks = [];
let _completed = [];

export function isActive() {
  return _active;
}

export function getStatus() {
  return {
    active: _active,
    goal: _goal,
    pendingTasks: _tasks.length,
    completedTasks: _completed.length,
    completed: _completed,
  };
}

export async function start(goal) {
  if (_active) return 'Автопилот уже работает, сэр.';

  _active = true;
  _goal = goal;
  _tasks = [];
  _completed = [];
  state.autopilotActive = true;

  const plan = await generate(
    `Цель: "${goal}"\n\nРазбей эту цель на конкретные шаги (3-7 шагов). Каждый шаг — короткая команда для ассистента на русском. Верни по одному шагу на строку, без нумерации.`,
    'Ты — планировщик задач. Отвечай только шагами, по одному на строку.',
    { numPredict: 200, temperature: 0.3 }
  );

  if (!plan) {
    _active = false;
    state.autopilotActive = false;
    return 'Не удалось составить план, сэр.';
  }

  _tasks = plan.split('\n').map(t => t.trim()).filter(t => t);

  return `Автопилот запущен. Цель: ${goal}. Шагов: ${_tasks.length}. Начинаю выполнение, сэр.`;
}

export async function tick() {
  if (!_active || !_tasks.length) return null;

  const task = _tasks.shift();
  console.log(`[autopilot] Task: ${task}`);

  // Find relevant tools
  const relevantTools = getRelevantTools(task);

  // Execute via tool-calling
  const { chat } = await import('./llm.js');
  const { SYSTEM_PROMPT } = await import('./config.js');
  const { getHistory } = await import('./history.js');

  const messages = [
    { role: 'system', content: SYSTEM_PROMPT + ' Автопилот: выполняй задачи автономно.' },
    { role: 'user', content: task },
  ];

  const data = await chat(messages, { tools: relevantTools });
  if (!data?.message) return { task, result: 'Нет ответа' };

  const toolCalls = data.message.tool_calls || [];
  const results = [];

  if (toolCalls.length) {
    for (const tc of toolCalls) {
      const fn = tc.function || {};
      const result = await execute(fn.name, fn.arguments || {});
      results.push(result);
    }
  }

  const content = data.message.content || results.join(' ');
  _completed.push({ task, result: content });

  if (!_tasks.length) {
    _active = false;
    state.autopilotActive = false;
    return { task, result: content, done: true };
  }

  return { task, result: content, remaining: _tasks.length };
}

export function stop() {
  _active = false;
  _tasks = [];
  _goal = '';
  state.autopilotActive = false;
  return 'Автопилот остановлен, сэр.';
}
