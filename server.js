import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import express from 'express';
import { WebSocketServer } from 'ws';

import { PORT, SYSTEM_PROMPT, USE_TOOL_CALLING, STOP_WORDS, LLM_MODEL } from './src/config.js';
import { isAvailable, listModels, chatStream, stripThink, chat } from './src/llm.js';
import { loadHistory, getHistory, resetHistory, getCompressedSummary, saveHistory, addToHistory } from './src/history.js';
import { handleCommand } from './src/commands.js';
import { askWithTools, getToolCount, getRelevantTools, execute } from './src/tools.js';
import { getContextStr as screenContext } from './src/screen.js';
import { getContextStr as memoryContext } from './src/memory.js';
import { state } from './src/state.js';
import * as screen from './src/screen.js';
import { speak, stopSpeaking, speakStreamingParallel, pregenerate } from './src/tts.js';
import { hasWake, stripWakeWord, listenAndTranscribe, cleanup, transcribe } from './src/audio.js';
import { startSTT, startTTS, stopAll as stopSidecars } from './src/sidecars.js';
import * as wellness from './src/wellness.js';
import * as briefing from './src/briefing.js';
import * as assistant from './src/assistant.js';
import * as emotion from './src/emotion.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = __dirname;

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

app.use(express.json({ limit: '10mb' }));
app.use(express.static(join(ROOT, 'public'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('manifest.json')) {
      res.setHeader('Content-Type', 'application/manifest+json');
    }
  },
}));

const SENTENCE_END = /[.!?…\n]/;

// === REST API ===

app.get('/api/status', async (req, res) => {
  const ok = await isAvailable();
  const models = ok ? await listModels() : [];
  res.json({
    online: ok,
    models,
    tools: getToolCount(),
    history: getHistory().length,
    state: { ...state },
  });
});

app.get('/api/tools', (req, res) => {
  const query = req.query.q || '';
  const tools = query ? getRelevantTools(query) : [];
  res.json({
    total: getToolCount(),
    relevant: tools.map(t => t.function.name),
  });
});

app.post('/api/chat', async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ error: 'text required' });

  try {
    const result = await processUserMessage(text, null);
    res.json(result);
  } catch (err) {
    console.error('[server] chat error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/chat/stream', async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ error: 'text required' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    const ctx = buildContextPrompt();
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT + (ctx ? ' ' + ctx : '') },
      ...getHistory(),
      { role: 'user', content: text },
    ];

    let full = '';
    for await (const chunk of chatStream(messages)) {
      full += chunk;
      res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
    }
    addToHistory('user', text);
    addToHistory('assistant', stripThink(full.trim()));
    await saveHistory();
    res.write('data: [DONE]\n\n');
    res.end();
  } catch (err) {
    res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
    res.end();
  }
});

app.post('/api/command', async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ error: 'text required' });
  const result = await handleCommand(text);
  res.json({ result });
});

app.get('/api/memory', (req, res) => {
  res.json({ context: memoryContext(), history: getHistory() });
});

app.post('/api/memory/reset', (req, res) => {
  resetHistory();
  res.json({ ok: true });
});

app.get('/api/screen', (req, res) => {
  res.json(screen.getContext());
});

app.get('/api/settings', async (req, res) => {
  const { LLM_MODEL, LLM_VISION_MODEL, TTS_USE_SAY_ONLY, TTS_SAY_VOICE,
    WHISPER_MODEL, DEFAULT_CITY, DEFAULT_TIMEZONE,
    BRIEFING_MORNING_HOUR, BRIEFING_EVENING_HOUR, USE_TOOL_CALLING,
    EMOTION_ANALYZE } = await import('./src/config.js');
  res.json({
    llm_model: LLM_MODEL,
    vision_model: LLM_VISION_MODEL,
    tts_say_only: TTS_USE_SAY_ONLY,
    tts_voice: TTS_SAY_VOICE,
    whisper_model: WHISPER_MODEL,
    city: DEFAULT_CITY,
    timezone: DEFAULT_TIMEZONE,
    morning_hour: BRIEFING_MORNING_HOUR,
    evening_hour: BRIEFING_EVENING_HOUR,
    tool_calling: USE_TOOL_CALLING,
    emotion: EMOTION_ANALYZE,
  });
});

// === Core message processing (shared by REST + WS) ===

async function processUserMessage(text, ws) {
  const send = (msg) => ws ? ws.send(JSON.stringify(msg)) : null;

  // 1. Proactive advice (productivity, sport, learning, etc.)
  const advice = assistant.getProactiveAdvice(text);
  if (advice) {
    addToHistory('user', text);
    addToHistory('assistant', advice);
    await saveHistory();
    if (ws) send({ type: 'response', content: advice });
    if (ws) speak(advice);
    return { type: 'content', content: advice };
  }

  // 2. Fast local commands (regex, no LLM)
  const cmdResult = await handleCommand(text);
  if (cmdResult !== null && cmdResult !== undefined) {
    if (cmdResult) {
      addToHistory('user', text);
      addToHistory('assistant', cmdResult);
      await saveHistory();
      if (ws) send({ type: 'response', content: cmdResult });
      if (ws) speak(cmdResult);
    }
    return { type: 'content', content: cmdResult };
  }

  // 3. Tool-calling with full context
  if (USE_TOOL_CALLING) {
    const ctx = buildContextPrompt();
    const history = getHistory();
    const opts = {
      ctx: {},
      onToolCall: (name, args) => {
        console.log(`[server] tool: ${name}`);
        if (ws) send({ type: 'tool_running', name, args });
      },
    };

    if (ws) {
      opts.ctx.confirm = async (command) => {
        send({ type: 'confirm_request', command });
        return new Promise((resolve) => {
          const timeout = setTimeout(() => {
            _pendingConfirms.delete(ws);
            resolve(false);
          }, 15000);
          _pendingConfirms.set(ws, { resolve, timeout });
        });
      };
    }

    const result = await askWithTools(history, text, ctx, opts);

    if (result.toolResults) {
      for (const r of result.toolResults) {
        if (ws) send({ type: 'tool_result', content: r });
        if (ws) speak(r);
      }
      return { type: 'tool_results', results: result.toolResults };
    }
    if (result.content) {
      if (ws) send({ type: 'response', content: result.content });
      if (ws) speak(result.content);
      return { type: 'content', content: result.content };
    }
  }

  // 4. Fallback: streaming chat with context
  const ctx = buildContextPrompt();
  const messages = [
    { role: 'system', content: SYSTEM_PROMPT + (ctx ? ' ' + ctx : '') },
    ...getHistory(),
    { role: 'user', content: text },
  ];

  let full = '';
  for await (const chunk of chatStream(messages)) {
    full += chunk;
    if (ws) send({ type: 'stream_chunk', chunk });
  }

  const answer = stripThink(full.trim());
  addToHistory('user', text);
  addToHistory('assistant', answer);
  await saveHistory();

  if (ws) speakStreamingParallel(splitSentences(answer));
  return { type: 'content', content: answer };
}

function splitSentences(text) {
  const sentences = [];
  let buf = '';
  for (const char of text) {
    buf += char;
    if (SENTENCE_END.test(char)) {
      const s = buf.trim();
      if (s) sentences.push(s);
      buf = '';
    }
  }
  if (buf.trim()) sentences.push(buf.trim());
  return sentences;
}

// === WebSocket (Realtime) ===

const clients = new Set();
const _pendingConfirms = new Map();

wss.on('connection', (ws) => {
  clients.add(ws);
  console.log('[ws] client connected, total:', clients.size);

  ws.on('message', async (data) => {
    try {
      const msg = JSON.parse(data.toString());
      await handleWsMessage(ws, msg);
    } catch (err) {
      console.error('[ws] error:', err.message);
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
    const pending = _pendingConfirms.get(ws);
    if (pending) {
      clearTimeout(pending.timeout);
      pending.resolve(false);
      _pendingConfirms.delete(ws);
    }
    console.log('[ws] client disconnected, total:', clients.size);
  });

  // Send current history on connect
  ws.send(JSON.stringify({
    type: 'connected',
    tools: getToolCount(),
    history: getHistory(),
  }));
});

async function handleWsMessage(ws, msg) {
  switch (msg.type) {
    case 'chat': {
      const { text } = msg;
      ws.send(JSON.stringify({ type: 'thinking' }));
      await processUserMessage(text, ws);
      ws.send(JSON.stringify({ type: 'done' }));
      break;
    }

    case 'chat_stream': {
      const { text } = msg;
      ws.send(JSON.stringify({ type: 'thinking' }));
      await processUserMessage(text, ws);
      ws.send(JSON.stringify({ type: 'done' }));
      break;
    }

    case 'command': {
      const result = await handleCommand(msg.text);
      ws.send(JSON.stringify({ type: 'command_result', result }));
      break;
    }

    case 'audio': {
      await handleAudio(ws, msg);
      break;
    }

    case 'confirm_response': {
      const pending = _pendingConfirms.get(ws);
      if (pending) {
        clearTimeout(pending.timeout);
        pending.resolve(!!msg.confirmed);
        _pendingConfirms.delete(ws);
      }
      break;
    }

    case 'stop_speaking': {
      stopSpeaking();
      ws.send(JSON.stringify({ type: 'stopped' }));
      break;
    }

    case 'reset_history': {
      resetHistory();
      ws.send(JSON.stringify({ type: 'history_reset' }));
      break;
    }
  }
}

// === Audio processing (C4 fix) ===

async function handleAudio(ws, msg) {
  if (!msg.data) {
    ws.send(JSON.stringify({ type: 'error', error: 'No audio data' }));
    return;
  }

  try {
    const buffer = Buffer.from(msg.data, 'base64');
    const tmpPath = join(tmpdir(), `jarvis_ws_${Date.now()}.wav`);
    mkdirSync(tmpdir(), { recursive: true });
    writeFileSync(tmpPath, buffer);

    ws.send(JSON.stringify({ type: 'transcribing' }));

    const text = await transcribe(tmpPath);
    cleanup(tmpPath);

    if (!text || !text.trim()) {
      ws.send(JSON.stringify({ type: 'transcript', text: '' }));
      ws.send(JSON.stringify({ type: 'error', error: 'Не расслышал, сэр.' }));
      return;
    }

    ws.send(JSON.stringify({ type: 'transcript', text }));

    if (emotion.isEnabled()) {
      const tmpPath2 = join(tmpdir(), `jarvis_emo_${Date.now()}.wav`);
      writeFileSync(tmpPath2, buffer);
      await emotion.analyzeAudio(tmpPath2);
      cleanup(tmpPath2);
    }

    let command = text;
    if (hasWake(text)) {
      command = stripWakeWord(text);
      if (!command) {
        speak('Да, сэр?');
        ws.send(JSON.stringify({ type: 'response', content: 'Да, сэр?' }));
        return;
      }
    }

    const flow = command.toLowerCase();
    if (STOP_WORDS.some(s => flow.includes(s))) {
      speak('Всегда к вашим услугам, сэр.');
      resetHistory();
      ws.send(JSON.stringify({ type: 'response', content: 'Всегда к вашим услугам, сэр.' }));
      ws.send(JSON.stringify({ type: 'done' }));
      return;
    }

    ws.send(JSON.stringify({ type: 'thinking' }));
    await processUserMessage(command, ws);
    ws.send(JSON.stringify({ type: 'done' }));
  } catch (err) {
    console.error('[audio] error:', err.message);
    ws.send(JSON.stringify({ type: 'error', error: 'Не удалось обработать аудио, сэр.' }));
  }
}

function buildContextPrompt() {
  const parts = [];
  const summary = getCompressedSummary();
  if (summary) parts.push(`Ранее мы обсуждали: ${summary}`);
  const sc = screenContext();
  if (sc) parts.push(sc);
  const mc = memoryContext();
  if (mc) parts.push(mc);
  if (emotion.isEnabled()) {
    const ec = emotion.getEmotionContext();
    if (ec) parts.push(ec);
  }
  return parts.join(' ');
}

// === Startup ===

export async function startServer() {
  const ok = await isAvailable();
  if (!ok) {
    console.warn('⚠️  Ollama не отвечает. Запустите: ollama serve');
  } else {
    const models = await listModels();
    console.log('✅ Ollama:', models.join(', ') || '(нет моделей)');
  }

  loadHistory();
  screen.start();
  briefing.startTracking();

  startSTT();
  startTTS();

  wellness.start(speak);
  briefing.startBriefingCheck(speak);

  // Pregenerate common JARVIS phrases in background
  setTimeout(() => pregenerate().catch(() => {}), 8000);

  server.listen(PORT, () => {
    console.log(`\n🟢 J.A.R.V.I.S. сервер запущен: http://localhost:${PORT}`);
    console.log(`   WebSocket: ws://localhost:${PORT}/ws`);
    console.log(`   Инструментов: ${getToolCount()}`);
    console.log(`   Голос: TTS + STT sidecars`);
    console.log(`   Ctrl+C для выхода\n`);
  });
}

process.on('SIGINT', () => {
  console.log('\nЗавершение...');
  stopSpeaking();
  screen.stop();
  wellness.stop();
  briefing.stopTracking();
  briefing.stopBriefingCheck();
  stopSidecars();
  process.exit(0);
});

export { app, server, wss };
