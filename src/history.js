import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DIALOG_FILE, MEMORY_DIR, MAX_HISTORY, SYSTEM_PROMPT } from './config.js';
import { generate, stripThink } from './llm.js';
import { writeJsonAtomic } from './fsutil.js';

const COMPRESS_OVERFLOW = 4;
let _history = [];
let _compressedSummary = '';

function persist() {
  try {
    writeJsonAtomic(DIALOG_FILE, _history);
  } catch (err) {
    console.error('[history] persist error:', err.message);
  }
}

export function loadHistory() {
  try {
    if (!existsSync(DIALOG_FILE)) return;
    const data = JSON.parse(readFileSync(DIALOG_FILE, 'utf8'));
    if (Array.isArray(data)) {
      _history = data.slice(-MAX_HISTORY);
    }
  } catch {
    /* file doesn't exist yet */
  }
}

export function resetHistory() {
  _history = [];
  persist();
}

export function getHistory() {
  return _history;
}

export function trimHistory() {
  if (_history.length > MAX_HISTORY) {
    _history.splice(0, _history.length - MAX_HISTORY);
  }
}

async function maybeCompress() {
  if (_history.length <= MAX_HISTORY + COMPRESS_OVERFLOW) return;

  const removeCount = _history.length - MAX_HISTORY;
  const toCompress = _history.slice(0, removeCount);

  const fullText = toCompress.map(msg => {
    const prefix = msg.role === 'user' ? 'Пользователь' : 'Джарвис';
    return `${prefix}: ${msg.content}`;
  }).join('\n');

  // Выжимка вытесняемых сообщений (best-effort). При недоступности LLM просто
  // пропускаем выжимку, но историю всё равно обрезаем, чтобы не росла бесконечно.
  try {
    const prev = _compressedSummary ? _compressedSummary + ' ' : '';
    const summary = await generate(
      `Сделай краткую выжимку этого диалога (1-2 предложения, на русском):\n\n${fullText}`,
      'Ты делатель выжимок. Отвечай 1-2 предложениями на русском.',
      { numPredict: 80, temperature: 0.0 }
    );
    if (summary) _compressedSummary = (prev + summary).slice(-600);
  } catch { /* нет LLM — пропускаем выжимку */ }

  // Обрезаем НА МЕСТЕ — сохраняем ссылку на массив (её держат вызывающие).
  _history.splice(0, removeCount);
}

export function getCompressedSummary() {
  return _compressedSummary;
}

export function addToHistory(role, content) {
  _history.push({ role, content });
  // Не обрезаем здесь: даём истории дорасти до порога сжатия (maybeCompress в
  // saveHistory), чтобы вытесняемые сообщения попадали в выжимку, а не терялись.
}

export async function saveHistory() {
  await maybeCompress();
  persist();
}

export function buildMessages(userText, contextPrompt = '') {
  const system = contextPrompt
    ? SYSTEM_PROMPT + ' ' + contextPrompt
    : SYSTEM_PROMPT;
  return [
    { role: 'system', content: system },
    ..._history,
    { role: 'user', content: userText },
  ];
}

export function buildMessagesNoUser(contextPrompt = '') {
  const system = contextPrompt
    ? SYSTEM_PROMPT + ' ' + contextPrompt
    : SYSTEM_PROMPT;
  return [
    { role: 'system', content: system },
    ..._history,
  ];
}
