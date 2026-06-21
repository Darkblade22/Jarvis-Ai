import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import express from 'express';
import { WebSocketServer } from 'ws';

import { PORT, SYSTEM_PROMPT, STOP_WORDS, LLM_MODEL } from './src/config.js';
import { isAvailable, listModels, chatStream, stripThink, chat, setActiveModel } from './src/llm.js';
import { loadHistory, getHistory, resetHistory, getCompressedSummary, saveHistory, addToHistory } from './src/history.js';
import { handleCommand } from './src/commands.js';
import { askWithTools, getToolCount, getRelevantTools, execute } from './src/tools.js';
import { getContextStr as screenContext } from './src/screen.js';
import { getContextStr as memoryContext } from './src/memory.js';
import { state } from './src/state.js';
import * as settings from './src/settings.js';
import * as screen from './src/screen.js';
import { speak, stopSpeaking, speakStreamingParallel, pregenerate } from './src/tts.js';
import { hasWake, stripWakeWord, listenAndTranscribe, cleanup, transcribe } from './src/audio.js';
import { startSTT, startTTS, stopAll as stopSidecars, waitForSidecar } from './src/sidecars.js';
import * as wellness from './src/wellness.js';
import * as briefing from './src/briefing.js';
import * as planner from './src/planner.js';
import * as assistant from './src/assistant.js';
import * as emotion from './src/emotion.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = __dirname;

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

// === Локальная авторизация ===
// Токен генерируется при каждом старте и внедряется в index.html.
// Защищает /api/* и WebSocket от других локальных процессов и (вместе с bind
// на 127.0.0.1 + проверкой Host) от доступа по сети и DNS-rebinding.
const API_TOKEN = randomBytes(24).toString('hex');

function isLocalHost(host) {
  if (!host) return false;
  const h = String(host).split(':')[0].toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

// Анти-DNS-rebinding: принимаем запросы только с локальным Host.
app.use((req, res, next) => {
  if (!isLocalHost(req.headers.host)) {
    return res.status(403).json({ error: 'forbidden host' });
  }
  next();
});

app.use(express.json({ limit: '10mb' }));

// Health-probe без токена (используется electron-main для проверки готовности).
app.get('/api/health', (req, res) => res.json({ ok: true }));

// index.html отдаём с внедрённым токеном (до express.static).
function serveIndex(req, res) {
  try {
    let html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
    html = html.replace('</head>',
      `  <script>window.__JARVIS_TOKEN__=${JSON.stringify(API_TOKEN)};</script>\n</head>`);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch {
    res.status(500).send('index load error');
  }
}
app.get('/', serveIndex);
app.get('/index.html', serveIndex);

app.use(express.static(join(ROOT, 'public'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('manifest.json')) {
      res.setHeader('Content-Type', 'application/manifest+json');
    }
  },
}));

// Токен обязателен для всех /api/* (кроме /api/health выше).
app.use('/api', (req, res, next) => {
  const token = req.headers['x-jarvis-token'] || req.query.token;
  if (token !== API_TOKEN) return res.status(401).json({ error: 'unauthorized' });
  next();
});

// Rate-limit на дорогие эндпоинты (защита от runaway-нагрузки на локальную модель).
const _rl = { count: 0, reset: 0 };
const RL_MAX_PER_MIN = 60;
app.use(['/api/chat', '/api/command'], (req, res, next) => {
  const now = Date.now();
  if (now > _rl.reset) { _rl.count = 0; _rl.reset = now + 60000; }
  if (_rl.count >= RL_MAX_PER_MIN) return res.status(429).json({ error: 'Слишком много запросов, сэр.' });
  _rl.count++;
  next();
});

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
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

app.post('/api/chat/stream', async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ error: 'text required' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  // Отмена генерации, если клиент закрыл соединение (экономия CPU локальной модели).
  const ac = new AbortController();
  req.on('close', () => ac.abort());

  try {
    const ctx = buildContextPrompt();
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT + (ctx ? ' ' + ctx : '') },
      ...getHistory(),
      { role: 'user', content: text },
    ];

    let full = '';
    for await (const chunk of chatStream(messages, { signal: ac.signal })) {
      full += chunk;
      res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
    }
    addToHistory('user', text);
    addToHistory('assistant', stripThink(full.trim()));
    await saveHistory();
    res.write('data: [DONE]\n\n');
    res.end();
  } catch (err) {
    console.error('[server] stream error:', err.message);
    res.write(`data: ${JSON.stringify({ error: 'Ошибка обработки запроса' })}\n\n`);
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

app.get('/api/settings', (req, res) => {
  res.json(settings.getAll());
});

app.post('/api/settings', (req, res) => {
  const applied = settings.update(req.body || {});
  // Применяем то, что можно безопасно менять на лету.
  setActiveModel(applied.llm_model);
  res.json(applied);
});

// === Планировщик недели ===

app.get('/api/planner', (req, res) => {
  const offset = parseInt(req.query.week, 10) || 0;
  res.json(planner.getWeek(offset));
});

app.post('/api/planner', (req, res) => {
  try {
    const item = planner.addItem(req.body || {});
    res.json(item);
  } catch (err) {
    res.status(400).json({ error: 'Неверные данные плана' });
  }
});

app.patch('/api/planner/:id', (req, res) => {
  const item = planner.updateItem(req.params.id, req.body || {});
  if (!item) return res.status(404).json({ error: 'not found' });
  res.json(item);
});

app.delete('/api/planner/:id', (req, res) => {
  const ok = planner.removeItem(req.params.id);
  res.json({ ok });
});

app.post('/api/planner/analyze', async (req, res) => {
  const offset = parseInt((req.body || {}).week, 10) || 0;
  const text = await planner.analyze(offset);
  // Озвучиваем разбор голосом Джарвиса.
  speak(text);
  res.json({ text });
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
  if (settings.get('tool_calling')) {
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

// Рассылка сообщения всем подключённым клиентам (напоминания планировщика и т.п.).
function broadcast(msg) {
  const payload = JSON.stringify(msg);
  for (const ws of clients) {
    try { if (ws.readyState === 1) ws.send(payload); } catch {}
  }
}

wss.on('connection', (ws, req) => {
  // Авторизация WS: токен в query + локальный Host (защита от сторонних подключений).
  let token = '';
  try { token = new URL(req.url, 'http://localhost').searchParams.get('token') || ''; } catch {}
  if (!isLocalHost(req.headers.host) || token !== API_TOKEN) {
    try { ws.close(1008, 'unauthorized'); } catch {}
    return;
  }
  clients.add(ws);
  screen.setPaused(false); // есть активный клиент — включаем опрос экрана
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
    if (clients.size === 0) screen.setPaused(true); // нет клиентов — паузим опрос экрана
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

  // Фоновый режим (always-on): реагируем ТОЛЬКО на обращение «Джарвис …».
  // Иначе любой фоновый разговор/шум дёргал бы ассистента.
  const requireWake = !!msg.requireWake;

  try {
    const buffer = Buffer.from(msg.data, 'base64');
    const tmpPath = join(tmpdir(), `jarvis_ws_${Date.now()}.wav`);
    mkdirSync(tmpdir(), { recursive: true });
    writeFileSync(tmpPath, buffer);

    // В фоновом режиме не шумим статусом «Распознаю…» на каждую реплику.
    if (!requireWake) ws.send(JSON.stringify({ type: 'transcribing' }));

    const text = await transcribe(tmpPath);
    cleanup(tmpPath);

    if (!text || !text.trim()) {
      if (requireWake) { ws.send(JSON.stringify({ type: 'wake_idle' })); return; }
      ws.send(JSON.stringify({ type: 'transcript', text: '' }));
      ws.send(JSON.stringify({ type: 'error', error: 'Не расслышал, сэр.' }));
      return;
    }

    // Гейт по ключевому слову: нет «Джарвис» — тихо игнорируем.
    if (requireWake && !hasWake(text)) {
      ws.send(JSON.stringify({ type: 'wake_idle' }));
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
        ws.send(JSON.stringify({ type: 'done' }));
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
    // Fallback: если сконфигурированной модели нет в Ollama — берём доступную,
    // чтобы ассистент не оставался без «мозга» из-за неверного тега в .env.
    const wanted = settings.get('llm_model') || LLM_MODEL;
    if (models.length && !models.includes(wanted)) {
      const pick = models.find(m => m.startsWith('qwen') && !m.includes('embed') && !m.includes('coder'))
        || models.find(m => !m.includes('embed') && !m.includes('llava') && !m.includes('coder'))
        || models[0];
      setActiveModel(pick);
      console.warn(`⚠️  Модель «${wanted}» не найдена в Ollama. Использую «${pick}».`);
    } else if (models.length) {
      setActiveModel(wanted);
    }
  }

  loadHistory();
  screen.start();
  briefing.startTracking();

  startSTT();
  startTTS();
  // Проверяем готовность голосовых сайдкаров в фоне (не блокируя старт сервера).
  Promise.all([waitForSidecar('stt', 15000), waitForSidecar('tts', 15000)]).then(([stt, tts]) => {
    if (!stt) console.warn('⚠️  STT (распознавание речи) недоступен — проверьте python3 и faster-whisper.');
    if (!tts) console.warn('⚠️  TTS-сайдкар недоступен — голос пойдёт через резерв (Piper/say).');
  }).catch(() => {});

  wellness.start(speak);
  briefing.startBriefingCheck(speak);
  planner.startReminderCheck(speak, broadcast);

  // Pregenerate common JARVIS phrases in background
  setTimeout(() => pregenerate().catch(() => {}), 8000);

  server.listen(PORT, '127.0.0.1', () => {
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
  planner.stopReminderCheck();
  stopSidecars();
  process.exit(0);
});

export { app, server, wss };
