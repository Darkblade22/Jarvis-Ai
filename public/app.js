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
      statusText.textContent = 'Слушаю, сэр';
      toolPanel.classList.add('hidden');
      break;

    case 'command_result':
      if (msg.result) addMessage(msg.result, 'jarvis');
      setOrbState('idle');
      break;

    case 'error':
      addMessage(`Ошибка: ${msg.error}`, 'jarvis');
      setOrbState('idle');
      statusText.textContent = 'Слушаю, сэр';
      break;

    case 'stopped':
      setOrbState('idle');
      statusText.textContent = 'Слушаю, сэр';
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

// === Init ===
loadConversationLocal();
connect();
setInterval(checkOllamaStatus, 30000);

// PWA service worker
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
