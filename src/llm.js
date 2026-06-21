import {
  OLLAMA_URL, LLM_MODEL, LLM_EMBED_MODEL, LLM_TIMEOUT, LLM_MAX_TOKENS,
  LLM_TEMPERATURE, LLM_KEEP_ALIVE, LLM_NUM_THREAD,
} from './config.js';

// Активная модель: по умолчанию из конфига. startServer может переопределить её
// через setActiveModel(), если сконфигурированная модель не загружена в Ollama.
let _activeModel = LLM_MODEL;
export function setActiveModel(model) {
  if (model && typeof model === 'string') _activeModel = model;
}
export function getActiveModel() {
  return _activeModel;
}

export function stripThink(text) {
  if (text.includes('</think>')) {
    return text.split('</think>')[1]?.trim() ?? text;
  }
  if (text.includes('<think>')) {
    return text.split('<think>')[0]?.trim() ?? text;
  }
  return text;
}

export async function generate(prompt, system = '', opts = {}) {
  const numPredict = opts.numPredict ?? 120;
  const temperature = opts.temperature ?? 0.0;
  const model = opts.model ?? _activeModel;

  try {
    const res = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      signal: AbortSignal.timeout(LLM_TIMEOUT * 1000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        system,
        prompt,
        stream: false,
        think: false,
        keep_alive: LLM_KEEP_ALIVE,
        options: {
          num_predict: numPredict,
          temperature,
          num_thread: LLM_NUM_THREAD,
        },
      }),
    });
    const data = await res.json();
    return stripThink((data.response || '').trim());
  } catch (err) {
    console.error('[llm] generate error:', err.message);
    return '';
  }
}

export async function chat(messages, opts = {}) {
  const model = opts.model ?? _activeModel;
  const stream = opts.stream ?? false;
  const tools = opts.tools;
  const signal = opts.signal;

  const body = {
    model,
    messages,
    stream,
    think: false,
    keep_alive: LLM_KEEP_ALIVE,
    options: {
      num_predict: opts.numPredict ?? LLM_MAX_TOKENS,
      temperature: opts.temperature ?? LLM_TEMPERATURE,
      num_thread: LLM_NUM_THREAD,
    },
  };
  if (tools) body.tools = tools;

  try {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      signal: signal ?? AbortSignal.timeout(LLM_TIMEOUT * 1000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (stream) return res;
    const data = await res.json();
    return data;
  } catch (err) {
    console.error('[llm] chat error:', err.message);
    return null;
  }
}

export async function* chatStream(messages, opts = {}) {
  const res = await chat(messages, { ...opts, stream: true });
  if (!res || !res.body) return;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        const piece = obj.message?.content || '';
        if (piece) yield piece;
        if (obj.done) return;
      } catch { /* skip invalid JSON */ }
    }
  }
}

export async function embed(text, model) {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/embeddings`, {
      method: 'POST',
      signal: AbortSignal.timeout(LLM_TIMEOUT * 1000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model ?? LLM_EMBED_MODEL,
        prompt: text,
      }),
    });
    const data = await res.json();
    return data.embedding || [];
  } catch (err) {
    console.error('[llm] embed error:', err.message);
    return [];
  }
}

export async function isAvailable() {
  try {
    const res = await fetch(OLLAMA_URL, {
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function listModels() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, {
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json();
    return (data.models || []).map(m => m.name);
  } catch {
    return [];
  }
}
