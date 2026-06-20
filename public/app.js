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
  div.textContent = text;
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
  saveConversationLocal();
}

function saveConversationLocal() {
  const msgs = [];
  for (const el of messages.children) {
    msgs.push({ text: el.textContent, role: el.className.replace('msg ', '') });
  }
  localStorage.setItem('jarvis_conversation', JSON.stringify(msgs.slice(-50)));
}

function loadConversationLocal() {
  try {
    const data = JSON.parse(localStorage.getItem('jarvis_conversation') || '[]');
    for (const m of data) {
      const div = document.createElement('div');
      div.className = `msg ${m.role}`;
      div.textContent = m.text;
      messages.appendChild(div);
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
settingsBtn.addEventListener('click', async () => {
  settingsOverlay.classList.remove('hidden');
  const res = await apiFetch('/api/status');
  const data = await res.json();
  const modelSelect = document.getElementById('set-model');
  modelSelect.innerHTML = '';
  for (const m of data.models || []) {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    modelSelect.appendChild(opt);
  }
});

settingsClose.addEventListener('click', () => {
  settingsOverlay.classList.add('hidden');
});

settingsOverlay.addEventListener('click', (e) => {
  if (e.target === settingsOverlay) {
    settingsOverlay.classList.add('hidden');
  }
});

async function loadSettings() {
  try {
    const res = await apiFetch('/api/settings');
    const s = await res.json();
    const modelSelect = document.getElementById('set-model');
    if (modelSelect && s.llm_model) {
      const opt = document.createElement('option');
      opt.value = s.llm_model;
      opt.textContent = s.llm_model;
      modelSelect.appendChild(opt);
    }
  } catch {}
}

// === Init ===
loadConversationLocal();
connect();

// PWA service worker
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
