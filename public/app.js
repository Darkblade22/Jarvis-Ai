const orb = document.getElementById('orb');
const statusText = document.getElementById('status-text');
const modelInfo = document.getElementById('model-info');
const messages = document.getElementById('messages');
const micBtn = document.getElementById('mic-btn');
const textForm = document.getElementById('text-form');
const textInput = document.getElementById('text-input');
const resetBtn = document.getElementById('reset-btn');
const stopBtn = document.getElementById('stop-btn');
const submitBtn = textForm.querySelector('button[type="submit"]');
const toolPanel = document.getElementById('tool-panel');
const toolNameEl = document.getElementById('tool-name');
const transcriptEl = document.getElementById('transcript');
const audioLevelEl = document.getElementById('audio-level');
const confirmDialog = document.getElementById('confirm-dialog');
const confirmText = document.getElementById('confirm-text');
const confirmYes = document.getElementById('confirm-yes');
const confirmNo = document.getElementById('confirm-no');
const settingsBtn = document.getElementById('settings-btn');
const settingsOverlay = document.getElementById('settings-overlay');
const settingsClose = document.getElementById('settings-close');

const TOKEN = (typeof window !== 'undefined' && window.__JARVIS_TOKEN__) || '';

function apiFetch(url, opts = {}) {
  const headers = { ...(opts.headers || {}), 'X-Jarvis-Token': TOKEN };
  return fetch(url, { ...opts, headers });
}

let ws = null;
let wsConnected = false;
let reconnectTimer = null;
let mediaRecorder = null;
let audioChunks = [];
let isRecording = false;
let audioContext = null;
let analyser = null;
let audioLevelInterval = null;

function setOrbState(st) {
  orb.className = `orb ${st}`;
}

function addMessage(text, role) {
  const div = document.createElement('div');
  div.className = `msg ${role}`;
  div.dataset.text = text;
  // Длинный вывод инструментов сворачиваем, чтобы не засорять чат.
  if (role === 'tool' && text && text.length > 160) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = text.slice(0, 80).trim() + '…';
    const body = document.createElement('div');
    body.className = 'tool-full';
    body.textContent = text;
    details.appendChild(summary);
    details.appendChild(body);
    div.appendChild(details);
  } else {
    div.textContent = text;
  }
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
  saveConversationLocal();
}

function saveConversationLocal() {
  const msgs = [];
  for (const el of messages.children) {
    msgs.push({ text: el.dataset.text ?? el.textContent, role: el.className.replace('msg ', '') });
  }
  localStorage.setItem('jarvis_conversation', JSON.stringify(msgs.slice(-50)));
}

function loadConversationLocal() {
  try {
    const data = JSON.parse(localStorage.getItem('jarvis_conversation') || '[]');
    for (const m of data) {
      addMessage(m.text, m.role);
    }
    messages.scrollTop = messages.scrollHeight;
  } catch {}
}

function connect() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${location.host}/ws?token=${encodeURIComponent(TOKEN)}`);

  ws.onopen = () => {
    wsConnected = true;
    setOrbState('idle');
    statusText.textContent = 'Слушаю, сэр';
    micBtn.disabled = false;
    textInput.disabled = false;
    submitBtn.disabled = false;
    textInput.focus();
    // Восстанавливаем фоновый режим, если он был включён ранее.
    if (localStorage.getItem('jarvis_always_on') && !alwaysOn) startAlwaysOn();
  };

  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    handleMessage(msg);
  };

  ws.onclose = () => {
    wsConnected = false;
    setOrbState('idle');
    statusText.textContent = 'Переподключение...';
    // НЕ блокируем текстовый ввод — можно отправить через REST
    textInput.disabled = false;
    submitBtn.disabled = false;
    micBtn.disabled = false;
    reconnectTimer = setTimeout(connect, 2000);
  };

  ws.onerror = () => {
    statusText.textContent = 'Ошибка соединения. Можно вводить текст.';
    setOrbState('idle');
  };
}

function handleMessage(msg) {
  switch (msg.type) {
    case 'connected':
      modelInfo.textContent = `Инструментов: ${msg.tools}`;
      if (msg.history && msg.history.length && !messages.children.length) {
        for (const h of msg.history) {
          addMessage(h.content, h.role === 'user' ? 'user' : 'jarvis');
        }
      }
      loadSettings();
      checkOllamaStatus();
      maybeShowOnboarding();
      break;

    case 'thinking':
      assistantBusy = true;
      setOrbState('thinking');
      statusText.textContent = 'Обрабатываю...';
      toolPanel.classList.add('hidden');
      break;

    case 'tool_running':
      toolPanel.classList.remove('hidden');
      toolNameEl.textContent = `Выполняю: ${msg.name}(${JSON.stringify(msg.args || {})})`;
      break;

    case 'tool_result':
      toolPanel.classList.add('hidden');
      addMessage(msg.content, 'tool');
      setOrbState('speaking');
      break;

    case 'transcribing':
      assistantBusy = true;
      transcriptEl.classList.remove('hidden');
      transcriptEl.textContent = 'Распознаю речь...';
      break;

    case 'transcript':
      if (msg.text) {
        transcriptEl.classList.remove('hidden');
        transcriptEl.textContent = msg.text;
        addMessage(msg.text, 'user');
        setTimeout(() => transcriptEl.classList.add('hidden'), 3000);
      } else {
        transcriptEl.classList.add('hidden');
      }
      break;

    case 'response':
      addMessage(msg.content, 'jarvis');
      setOrbState('speaking');
      statusText.textContent = 'Отвечаю, сэр';
      setTimeout(() => {
        if (orb.classList.contains('speaking')) {
          setOrbState('idle');
          statusText.textContent = 'Слушаю, сэр';
        }
      }, 3000);
      break;

    case 'stream_chunk':
      setOrbState('speaking');
      break;

    case 'confirm_request':
      confirmDialog.classList.remove('hidden');
      confirmText.textContent = `Выполнить команду: ${msg.command}`;
      break;

    case 'done':
      setOrbState('idle');
      statusText.textContent = alwaysOn ? 'Фоновый режим: жду «Джарвис…»' : 'Слушаю, сэр';
      toolPanel.classList.add('hidden');
      aoReleaseBusy();
      break;

    case 'wake_idle':
      // Фоновая реплика без обращения «Джарвис» — просто ждём дальше.
      setOrbState('idle');
      if (alwaysOn) statusText.textContent = 'Фоновый режим: жду «Джарвис…»';
      assistantBusy = false;
      break;

    case 'command_result':
      if (msg.result) addMessage(msg.result, 'jarvis');
      setOrbState('idle');
      break;

    case 'error':
      addMessage(`Ошибка: ${msg.error}`, 'jarvis');
      setOrbState('idle');
      statusText.textContent = alwaysOn ? 'Фоновый режим: жду «Джарвис…»' : 'Слушаю, сэр';
      aoReleaseBusy();
      break;

    case 'stopped':
      setOrbState('idle');
      statusText.textContent = alwaysOn ? 'Фоновый режим: жду «Джарвис…»' : 'Слушаю, сэр';
      assistantBusy = false;
      break;

    case 'planner_reminder':
      addMessage(`🔔 ${msg.text || `Напоминание: ${msg.title} (${msg.time})`}`, 'jarvis');
      setOrbState('speaking');
      statusText.textContent = 'Напоминание, сэр';
      setTimeout(() => {
        if (orb.classList.contains('speaking')) {
          setOrbState('idle');
          statusText.textContent = alwaysOn ? 'Фоновый режим: жду «Джарвис…»' : 'Слушаю, сэр';
        }
      }, 4000);
      break;

    case 'history_reset':
      messages.innerHTML = '';
      addMessage('Контекст очищен, сэр.', 'jarvis');
      saveConversationLocal();
      break;
  }
}

function sendText(text) {
  if (!text.trim()) return;
  addMessage(text, 'user');
  setOrbState('thinking');
  statusText.textContent = 'Обрабатываю...';

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'chat', text }));
  } else {
    // REST fallback
    apiFetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
      .then(r => r.json())
      .then(d => {
        if (d.type === 'tool_results' && d.results) {
          for (const r of d.results) addMessage(r, 'tool');
        }
        if (d.content) addMessage(d.content, 'jarvis');
        if (d.error) addMessage('Ошибка: ' + d.error, 'jarvis');
        setOrbState('idle');
        statusText.textContent = 'Слушаю, сэр';
      })
      .catch(err => {
        addMessage('Ошибка: ' + err.message, 'jarvis');
        setOrbState('idle');
        statusText.textContent = 'Слушаю, сэр';
      });
  }
}

textForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = textInput.value.trim();
  if (!text) return;
  sendText(text);
  textInput.value = '';
});

// === Confirm dialog ===
confirmYes.addEventListener('click', () => {
  if (ws) ws.send(JSON.stringify({ type: 'confirm_response', confirmed: true }));
  confirmDialog.classList.add('hidden');
});

confirmNo.addEventListener('click', () => {
  if (ws) ws.send(JSON.stringify({ type: 'confirm_response', confirmed: false }));
  confirmDialog.classList.add('hidden');
});

// === Voice recording + audio level ===
micBtn.addEventListener('click', async () => {
  if (isRecording) {
    stopRecording();
  } else {
    await startRecording();
  }
});

async function startRecording() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });

    // Audio level visualizer
    audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(stream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    audioLevelEl.classList.remove('hidden');
    audioLevelEl.classList.add('active');
    const dataArray = new Uint8Array(analyser.frequencyBinCount);
    audioLevelInterval = setInterval(() => {
      analyser.getByteFrequencyData(dataArray);
      const avg = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
      const intensity = Math.min(1, avg / 100);
      orb.style.transform = `scale(${1 + intensity * 0.15})`;
      orb.style.boxShadow = `0 0 ${30 + intensity * 40}px rgba(0, 212, 255, ${0.3 + intensity * 0.5})`;
    }, 80);

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      const audioBlob = new Blob(audioChunks, { type: 'audio/webm' });
      const reader = new FileReader();
      reader.onloadend = () => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          const base64 = reader.result.split(',')[1];
          ws.send(JSON.stringify({ type: 'audio', data: base64, format: 'webm' }));
        }
      };
      reader.readAsDataURL(audioBlob);
      stream.getTracks().forEach(t => t.stop());
      if (audioContext) audioContext.close();
      audioContext = null;
    };

    mediaRecorder.start();
    isRecording = true;
    setOrbState('listening');
    statusText.textContent = 'Слушаю...';
    micBtn.querySelector('span').textContent = 'Стоп';
  } catch (err) {
    console.error('Microphone error:', err);
    statusText.textContent = 'Нет доступа к микрофону';
    setOrbState('error');
  }
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  if (audioLevelInterval) {
    clearInterval(audioLevelInterval);
    audioLevelInterval = null;
  }
  audioLevelEl.classList.add('hidden');
  audioLevelEl.classList.remove('active');
  orb.style.transform = '';
  orb.style.boxShadow = '';
  isRecording = false;
  setOrbState('idle');
  statusText.textContent = 'Обрабатываю...';
  micBtn.querySelector('span').textContent = 'Голос';
}

// === Always-on фоновое прослушивание (wake word «Джарвис») ===
// Непрерывно слушаем микрофон, простым VAD выделяем реплики и шлём их на сервер
// с флагом requireWake. Сервер отвечает только если услышал «Джарвис …».
// Работает и при скрытом окне (backgroundThrottling отключён в Electron).
const listenToggle = document.getElementById('listen-toggle');

const AO_START = 0.045;     // RMS-порог начала речи
const AO_END = 0.030;       // RMS ниже — тишина
const AO_SILENCE_MS = 900;  // столько тишины завершает реплику
const AO_MAX_MS = 12000;    // предохранитель от бесконечной записи
const AO_COOLDOWN_MS = 1200;// пауза после ответа Джарвиса (анти-самоотклик)

let alwaysOn = false;
let aoStream = null, aoCtx = null, aoAnalyser = null, aoData = null, aoRAF = null;
let aoRecorder = null, aoChunks = [];
let aoInUtterance = false, aoSilenceStart = 0, aoUtterStart = 0;
let assistantBusy = false;  // Джарвис думает/говорит — не записываем

async function startAlwaysOn() {
  if (alwaysOn) return;
  try {
    aoStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (err) {
    console.error('always-on mic error:', err);
    statusText.textContent = 'Нет доступа к микрофону';
    return;
  }
  alwaysOn = true;
  localStorage.setItem('jarvis_always_on', '1');
  listenToggle.classList.add('active');
  listenToggle.setAttribute('aria-pressed', 'true');

  aoCtx = new AudioContext();
  const src = aoCtx.createMediaStreamSource(aoStream);
  aoAnalyser = aoCtx.createAnalyser();
  aoAnalyser.fftSize = 512;
  src.connect(aoAnalyser);
  aoData = new Uint8Array(aoAnalyser.fftSize);
  statusText.textContent = 'Фоновый режим: жду «Джарвис…»';
  aoLoop();
}

function stopAlwaysOn() {
  alwaysOn = false;
  localStorage.removeItem('jarvis_always_on');
  listenToggle.classList.remove('active');
  listenToggle.setAttribute('aria-pressed', 'false');
  if (aoRAF) { cancelAnimationFrame(aoRAF); aoRAF = null; }
  if (aoRecorder && aoRecorder.state !== 'inactive') { try { aoRecorder.stop(); } catch {} }
  aoRecorder = null;
  if (aoStream) { aoStream.getTracks().forEach(t => t.stop()); aoStream = null; }
  if (aoCtx) { aoCtx.close().catch(() => {}); aoCtx = null; }
  aoInUtterance = false;
  setOrbState('idle');
  statusText.textContent = wsConnected ? 'Слушаю, сэр' : 'Переподключение...';
}

function aoRMS() {
  aoAnalyser.getByteTimeDomainData(aoData);
  let sum = 0;
  for (let i = 0; i < aoData.length; i++) {
    const v = (aoData[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / aoData.length);
}

function aoLoop() {
  if (!alwaysOn) return;
  aoRAF = requestAnimationFrame(aoLoop);
  // Пока Джарвис обрабатывает/отвечает — не записываем (чтобы не услышать себя).
  if (assistantBusy || isRecording) return;

  const rms = aoRMS();
  const now = performance.now();

  if (!aoInUtterance) {
    if (rms > AO_START) {
      aoInUtterance = true;
      aoUtterStart = now;
      aoSilenceStart = 0;
      aoStartRecording();
      setOrbState('listening');
    }
  } else {
    if (rms < AO_END) {
      if (!aoSilenceStart) aoSilenceStart = now;
      else if (now - aoSilenceStart > AO_SILENCE_MS) aoFinishUtterance();
    } else {
      aoSilenceStart = 0;
    }
    if (now - aoUtterStart > AO_MAX_MS) aoFinishUtterance();
  }
}

function aoStartRecording() {
  aoChunks = [];
  try {
    aoRecorder = new MediaRecorder(aoStream, { mimeType: 'audio/webm' });
  } catch {
    try { aoRecorder = new MediaRecorder(aoStream); } catch { return; }
  }
  aoRecorder.ondataavailable = (e) => { if (e.data.size > 0) aoChunks.push(e.data); };
  aoRecorder.onstop = () => {
    const blob = new Blob(aoChunks, { type: 'audio/webm' });
    aoChunks = [];
    // Слишком короткий фрагмент — почти наверняка шум, не шлём.
    if (blob.size < 1600) { if (!assistantBusy) setOrbState('idle'); return; }
    const reader = new FileReader();
    reader.onloadend = () => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        assistantBusy = true; // ждём вердикт сервера, пока не шлём новое
        ws.send(JSON.stringify({
          type: 'audio',
          data: reader.result.split(',')[1],
          format: 'webm',
          requireWake: true,
        }));
      }
    };
    reader.readAsDataURL(blob);
  };
  aoRecorder.start();
}

function aoFinishUtterance() {
  aoInUtterance = false;
  aoSilenceStart = 0;
  setOrbState('idle');
  if (aoRecorder && aoRecorder.state !== 'inactive') { try { aoRecorder.stop(); } catch {} }
}

// Сервер закончил обработку — снимаем блокировку с небольшим запасом,
// чтобы не поймать «хвост» собственного TTS.
function aoReleaseBusy() {
  setTimeout(() => { assistantBusy = false; }, AO_COOLDOWN_MS);
}

listenToggle.addEventListener('click', () => {
  if (alwaysOn) stopAlwaysOn();
  else startAlwaysOn();
});

// === Buttons ===
resetBtn.addEventListener('click', () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'reset_history' }));
  } else {
    apiFetch('/api/memory/reset', { method: 'POST' })
      .then(() => {
        messages.innerHTML = '';
        addMessage('Контекст очищен, сэр.', 'jarvis');
        saveConversationLocal();
      })
      .catch(() => {});
  }
});

stopBtn.addEventListener('click', () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'stop_speaking' }));
  }
  stopSpeaking();
});

function stopSpeaking() {
  setOrbState('idle');
  statusText.textContent = 'Слушаю, сэр';
}

// === Keyboard shortcuts ===
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    stopBtn.click();
    return;
  }

  if (e.code === 'Space' && document.activeElement !== textInput) {
    e.preventDefault();
    micBtn.click();
    return;
  }

  if (e.key === '/' && document.activeElement !== textInput) {
    e.preventDefault();
    textInput.focus();
    return;
  }
});

// === Settings ===
const setEmotion = document.getElementById('set-emotion');
const setTools = document.getElementById('set-tools');
const setCity = document.getElementById('set-city');
const setMorning = document.getElementById('set-morning');
const setEvening = document.getElementById('set-evening');
const settingsStatus = document.getElementById('settings-status');

let _currentSettings = {};

async function openSettings() {
  settingsOverlay.classList.remove('hidden');
  // Список моделей + текущие настройки
  let models = [];
  try {
    const statusRes = await apiFetch('/api/status');
    const statusData = await statusRes.json();
    models = statusData.models || [];
  } catch {}

  try {
    const res = await apiFetch('/api/settings');
    _currentSettings = await res.json();
  } catch { _currentSettings = {}; }

  const modelSelect = document.getElementById('set-model');
  modelSelect.innerHTML = '';
  const opts = new Set(models);
  if (_currentSettings.llm_model) opts.add(_currentSettings.llm_model);
  for (const m of opts) {
    const opt = document.createElement('option');
    opt.value = m; opt.textContent = m;
    if (m === _currentSettings.llm_model) opt.selected = true;
    modelSelect.appendChild(opt);
  }
  if (setEmotion) setEmotion.checked = !!_currentSettings.emotion;
  if (setTools) setTools.checked = _currentSettings.tool_calling !== false;
  if (setCity && _currentSettings.city) setCity.value = _currentSettings.city;
  if (setMorning && _currentSettings.morning_hour != null) setMorning.value = _currentSettings.morning_hour;
  if (setEvening && _currentSettings.evening_hour != null) setEvening.value = _currentSettings.evening_hour;
  if (settingsStatus) settingsStatus.textContent = '';
}

settingsBtn.addEventListener('click', openSettings);

async function saveSettings() {
  const patch = {
    llm_model: document.getElementById('set-model').value,
    emotion: setEmotion ? setEmotion.checked : undefined,
    tool_calling: setTools ? setTools.checked : undefined,
    city: setCity ? setCity.value : undefined,
    morning_hour: setMorning ? setMorning.value : undefined,
    evening_hour: setEvening ? setEvening.value : undefined,
  };
  try {
    const res = await apiFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    _currentSettings = await res.json();
    if (settingsStatus) {
      settingsStatus.textContent = 'Сохранено ✓';
      setTimeout(() => { if (settingsStatus) settingsStatus.textContent = ''; }, 2000);
    }
  } catch {
    if (settingsStatus) settingsStatus.textContent = 'Ошибка сохранения';
  }
}

function closeSettings() {
  saveSettings();
  settingsOverlay.classList.add('hidden');
}

settingsClose.addEventListener('click', closeSettings);

settingsOverlay.addEventListener('click', (e) => {
  if (e.target === settingsOverlay) closeSettings();
});

// loadSettings вызывается на connect — подгружает текущие значения без открытия панели.
async function loadSettings() {
  try {
    const res = await apiFetch('/api/settings');
    _currentSettings = await res.json();
  } catch {}
}

// === Статус Ollama (офлайн-индикатор) ===
async function checkOllamaStatus() {
  try {
    const res = await apiFetch('/api/status');
    const data = await res.json();
    if (!data.online) {
      modelInfo.textContent = '⚠ Ollama офлайн — запустите: ollama serve';
      modelInfo.style.color = 'var(--warning)';
    } else {
      modelInfo.style.color = '';
      const model = (data.models && data.models[0]) || '';
      modelInfo.textContent = `Инструментов: ${data.tools}${model ? ' · ' + model : ''}`;
    }
  } catch {}
}

// === Онбординг (первый запуск) ===
function maybeShowOnboarding() {
  if (localStorage.getItem('jarvis_onboarded')) return;
  const onboard = document.getElementById('onboarding');
  if (onboard) onboard.classList.remove('hidden');
}

function dismissOnboarding() {
  const onboard = document.getElementById('onboarding');
  if (onboard) onboard.classList.add('hidden');
  localStorage.setItem('jarvis_onboarded', '1');
}

const onboardClose = document.getElementById('onboarding-close');
if (onboardClose) onboardClose.addEventListener('click', dismissOnboarding);

// Клик по примеру команды — подставить в поле ввода
document.querySelectorAll('.onboard-example').forEach(el => {
  el.addEventListener('click', () => {
    textInput.value = el.textContent.replace(/^«|»$/g, '');
    dismissOnboarding();
    textInput.focus();
  });
});

// === Планировщик недели ===
const plannerBtn = document.getElementById('planner-btn');
const plannerOverlay = document.getElementById('planner-overlay');
const plannerClose = document.getElementById('planner-close');
const plannerWeek = document.getElementById('planner-week');
const plannerTitle = document.getElementById('planner-title');
const plannerPrev = document.getElementById('planner-prev');
const plannerNext = document.getElementById('planner-next');
const plannerToday = document.getElementById('planner-today');
const plannerAnalyze = document.getElementById('planner-analyze');
const plannerAnalysis = document.getElementById('planner-analysis');

let plannerOffset = 0;

function fmtDateRu(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}`;
}

async function loadPlannerWeek() {
  try {
    const res = await apiFetch(`/api/planner?week=${plannerOffset}`);
    const week = await res.json();
    renderPlannerWeek(week);
  } catch {
    plannerWeek.textContent = 'Не удалось загрузить планы.';
  }
}

function renderPlannerWeek(week) {
  plannerWeek.innerHTML = '';
  const label = plannerOffset === 0 ? 'Эта неделя'
    : plannerOffset === -1 ? 'Прошлая неделя'
    : plannerOffset === 1 ? 'Следующая неделя'
    : `Неделя c ${fmtDateRu(week.start)}`;
  plannerTitle.textContent = label;

  for (const day of week.days) {
    const card = document.createElement('div');
    card.className = 'day-card' + (day.isToday ? ' today' : '');

    const head = document.createElement('div');
    head.className = 'day-head';
    const name = document.createElement('span');
    name.textContent = day.weekday;
    const date = document.createElement('span');
    date.className = 'day-date';
    date.textContent = fmtDateRu(day.date);
    head.append(name, date);
    card.appendChild(head);

    if (!day.items.length) {
      const empty = document.createElement('div');
      empty.className = 'day-empty';
      empty.textContent = 'нет планов';
      card.appendChild(empty);
    }

    for (const it of day.items) {
      const row = document.createElement('div');
      row.className = 'plan-item' + (it.done ? ' done' : '');

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = it.done;
      cb.title = 'Выполнено';
      cb.addEventListener('change', () => togglePlanItem(it.id, cb.checked));

      const time = document.createElement('span');
      time.className = 'pi-time';
      time.textContent = it.time || '—';

      const title = document.createElement('span');
      title.className = 'pi-title';
      title.textContent = it.title;

      const del = document.createElement('button');
      del.className = 'pi-del';
      del.textContent = '✕';
      del.title = 'Удалить';
      del.addEventListener('click', () => deletePlanItem(it.id));

      row.append(cb, time, title, del);
      card.appendChild(row);
    }

    // Форма добавления
    const form = document.createElement('form');
    form.className = 'day-add';
    const timeInput = document.createElement('input');
    timeInput.type = 'time';
    timeInput.title = 'Время (необязательно)';
    const textInput2 = document.createElement('input');
    textInput2.type = 'text';
    textInput2.placeholder = 'Добавить дело…';
    const addBtn = document.createElement('button');
    addBtn.type = 'submit';
    addBtn.textContent = '+';
    form.append(timeInput, textInput2, addBtn);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = textInput2.value.trim();
      if (!title) return;
      await addPlanItem(day.date, timeInput.value || null, title);
      textInput2.value = '';
      timeInput.value = '';
    });
    card.appendChild(form);

    plannerWeek.appendChild(card);
  }
}

async function addPlanItem(date, time, title) {
  try {
    await apiFetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, time, title }),
    });
    loadPlannerWeek();
  } catch {}
}

async function togglePlanItem(id, done) {
  try {
    await apiFetch(`/api/planner/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ done }),
    });
    loadPlannerWeek();
  } catch {}
}

async function deletePlanItem(id) {
  try {
    await apiFetch(`/api/planner/${id}`, { method: 'DELETE' });
    loadPlannerWeek();
  } catch {}
}

function openPlanner() {
  plannerOverlay.classList.remove('hidden');
  plannerAnalysis.classList.add('hidden');
  loadPlannerWeek();
}

function closePlanner() {
  plannerOverlay.classList.add('hidden');
}

plannerBtn.addEventListener('click', openPlanner);
plannerClose.addEventListener('click', closePlanner);
plannerOverlay.addEventListener('click', (e) => { if (e.target === plannerOverlay) closePlanner(); });
plannerPrev.addEventListener('click', () => { plannerOffset--; loadPlannerWeek(); });
plannerNext.addEventListener('click', () => { plannerOffset++; loadPlannerWeek(); });
plannerToday.addEventListener('click', () => { plannerOffset = 0; loadPlannerWeek(); });

plannerAnalyze.addEventListener('click', async () => {
  plannerAnalysis.classList.remove('hidden');
  plannerAnalysis.textContent = 'Джарвис анализирует расписание…';
  try {
    const res = await apiFetch('/api/planner/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ week: plannerOffset }),
    });
    const data = await res.json();
    plannerAnalysis.textContent = data.text || 'Анализ недоступен.';
  } catch {
    plannerAnalysis.textContent = 'Не удалось получить анализ.';
  }
});

// === Init ===
loadConversationLocal();
connect();
setInterval(checkOllamaStatus, 30000);

// PWA service worker
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
