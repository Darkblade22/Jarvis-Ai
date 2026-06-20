import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DIALOG_FILE, MEMORY_DIR, MAX_HISTORY, SYSTEM_PROMPT } from './config.js';
import { generate, stripThink } from './llm.js';

const COMPRESS_OVERFLOW = 4;
let _history = [];
let _compressedSummary = '';

function persist() {
  try {
    mkdirSync(MEMORY_DIR, { recursive: true });
    writeFileSync(DIALOG_FILE, JSON.stringify(_history, null, 2), 'utf8');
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

  const toCompress = _history.slice(0, _history.length - MAX_HISTORY);
  const recent = _history.slice(_history.length - MAX_HISTORY);

  const textParts = toCompress.map(msg => {
    const prefix = msg.role === 'user' ? 'Пользователь' : 'Джарвис';
    return `${prefix}: ${msg.content}`;
  });
  const fullText = textParts.join('\n');

  const summary = await generate(
    `Сделай краткую выжимку этого диалога (1-2 предложения, на русском):\n\n${fullText}`,
    'Ты делатель выжимок. Отвечай 1-2 предложениями на русском.',
    { numPredict: 80, temperature: 0.0 }
  );

  if (summary) {
    _compressedSummary = summary;
    _history = recent;
  }
}

export function getCompressedSummary() {
  return _compressedSummary;
}

export function addToHistory(role, content) {
  _history.push({ role, content });
  trimHistory();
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
