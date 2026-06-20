#!/usr/bin/env node
/**
 * J.A.R.V.I.S. Launcher — запуск и управление ассистентом.
 *
 * Команды:
 *   node jarvis-launcher.js           — старт сервера + браузер
 *   node jarvis-launcher.js start     — то же самое
 *   node jarvis-launcher.js stop      — остановить сервер
 *   node jarvis-launcher.js status    — статус (запущен/остановлен)
 *   node jarvis-launcher.js restart   — перезапуск
 *   node jarvis-launcher.js setup     — проверка и установка зависимостей
 *   node jarvis-launcher.js logs      — просмотр логов
 *   node jarvis-launcher.js autostart — добавить в автозапуск macOS
 */

import { execFileSync, spawn, execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const PID_FILE = join(ROOT, '.jarvis.pid');
const LOG_FILE = join(ROOT, '.jarvis.log');
const PORT = parseInt(process.env.PORT || '3000', 10);

const COLORS = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
};

function c(color, text) {
  return `${COLORS[color] || ''}${text}${COLORS.reset}`;
}

// === Utilities ===

function isRunning() {
  if (!existsSync(PID_FILE)) return false;
  try {
    const pid = parseInt(readFileSync(PID_FILE, 'utf8').trim(), 10);
    process.kill(pid, 0);
    return pid;
  } catch {
    unlinkSync(PID_FILE);
    return false;
  }
}

function getPid() {
  if (!existsSync(PID_FILE)) return null;
  return parseInt(readFileSync(PID_FILE, 'utf8').trim(), 10);
}

function checkCommand(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

async function checkOllama() {
  try {
    const res = await fetch('http://localhost:11434/api/tags', {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { running: false, models: [] };
    const data = await res.json();
    return { running: true, models: (data.models || []).map(m => m.name) };
  } catch {
    return { running: false, models: [] };
  }
}

async function checkServer() {
  try {
    const res = await fetch(`http://localhost:${PORT}/api/status`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data;
  } catch {
    return false;
  }
}

function openBrowser(url) {
  try {
    execFileSync('open', [url], { stdio: 'pipe' });
  } catch {}
}

function showNotification(title, message) {
  try {
    const safeTitle = title.replace(/"/g, '\\"');
    const safeMsg = message.replace(/"/g, '\\"');
    execFileSync('osascript', ['-e',
      `display notification "${safeMsg}" with title "${safeTitle}"`], { stdio: 'pipe' });
  } catch {}
}

// === Setup / dependency check ===

async function setup() {
  console.log(c('bold', '\n╔══════════════════════════════════════════╗'));
  console.log(c('bold', '║   J.A.R.V.I.S. — Настройка зависимостей  ║'));
  console.log(c('bold', '╚══════════════════════════════════════════╝\n'));

  const checks = [
    { name: 'Node.js', cmd: 'node', install: 'brew install node', critical: true },
    { name: 'npm', cmd: 'npm', install: 'brew install node', critical: true },
    { name: 'Ollama', cmd: 'ollama', install: 'brew install ollama', critical: true },
    { name: 'SoX (аудио)', cmd: 'sox', install: 'brew install sox', critical: false },
    { name: 'ffmpeg', cmd: 'ffmpeg', install: 'brew install ffmpeg', critical: false },
    { name: 'yt-dlp (YouTube)', cmd: 'yt-dlp', install: 'brew install yt-dlp', critical: false },
    { name: 'Python 3', cmd: 'python3', install: 'brew install python', critical: true },
  ];

  let allOk = true;
  let criticalOk = true;

  for (const check of checks) {
    const ok = checkCommand(check.cmd);
    const icon = ok ? c('green', '✓') : c('red', '✗');
    const status = ok ? c('green', 'установлен') : c('red', 'не найден');
    console.log(`  ${icon} ${check.name.padEnd(20)} ${status}`);
    if (!ok) {
      console.log(`    ${c('dim', 'Установка:')} ${check.install}`);
      if (check.critical) criticalOk = false;
      allOk = false;
    }
  }

  // Python packages
  console.log(c('dim', '\n  Python пакеты:'));
  const pyPackages = [
    { name: 'faster-whisper (STT)', cmd: 'faster_whisper', pip: 'faster-whisper' },
    { name: 'piper-tts (TTS)', cmd: 'piper', pip: 'piper-tts' },
  ];

  for (const pkg of pyPackages) {
    let ok = false;
    try {
      execFileSync('python3', ['-c', `import ${pkg.cmd}`], { stdio: 'pipe', timeout: 5000 });
      ok = true;
    } catch {}
    const icon = ok ? c('green', '✓') : c('yellow', '○');
    const status = ok ? c('green', 'установлен') : c('yellow', 'не найден (опционально)');
    console.log(`  ${icon} ${pkg.name.padEnd(20)} ${status}`);
    if (!ok) console.log(`    ${c('dim', 'Установка:')} pip3 install ${pkg.pip}`);
  }

  // Node modules
  console.log(c('dim', '\n  Node.js модули:'));
  const nodeModulesOk = existsSync(join(ROOT, 'node_modules'));
  const icon = nodeModulesOk ? c('green', '✓') : c('red', '✗');
  console.log(`  ${icon} node_modules/        ${nodeModulesOk ? c('green', 'установлены') : c('red', 'не установлены')}`);
  if (!nodeModulesOk) {
    console.log(`    ${c('dim', 'Установка:')} npm install`);
    allOk = false;
  }

  // Ollama models
  console.log(c('dim', '\n  Модели Ollama:'));
  const ollama = await checkOllama();
  if (ollama.running) {
    const requiredModels = [
      { name: 'qwen3.5:9b', label: 'Основная LLM' },
      { name: 'llava:7b', label: 'Vision (опционально)' },
      { name: 'nomic-embed-text', label: 'Embeddings (опционально)' },
      { name: 'qwen2.5-coder:7b', label: 'Код-агент (опционально)' },
    ];
    for (const m of requiredModels) {
      const installed = ollama.models.includes(m.name);
      const icon = installed ? c('green', '✓') : c('yellow', '○');
      const status = installed ? c('green', 'загружена') : c('yellow', 'не загружена');
      console.log(`  ${icon} ${m.name.padEnd(22)} ${status} ${c('dim', '(' + m.label + ')')}`);
      if (!installed) console.log(`    ${c('dim', 'Установка:')} ollama pull ${m.name}`);
    }
  } else {
    console.log(`  ${c('red', '✗')} Ollama не запущена. Запустите: ollama serve`);
    criticalOk = false;
  }

  // Piper model
  console.log(c('dim', '\n  Голосовые модели:'));
  const piperModel = existsSync(join(ROOT, 'ru_RU-dmitri-medium.onnx'));
  const pIcon = piperModel ? c('green', '✓') : c('yellow', '○');
  console.log(`  ${pIcon} Piper (русский)      ${piperModel ? c('green', 'найдена') : c('yellow', 'не найдена')}`);
  if (!piperModel) {
    console.log(`    ${c('dim', 'Скачивание:')} curl -L -o ru_RU-dmitri-medium.onnx "https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium.onnx"`);
  }

  // .env
  const envOk = existsSync(join(ROOT, '.env'));
  const eIcon = envOk ? c('green', '✓') : c('yellow', '○');
  console.log(`  ${eIcon} .env                ${envOk ? c('green', 'найден') : c('yellow', 'не найден (используются дефолты)')}`);
  if (!envOk && existsSync(join(ROOT, '.env.example'))) {
    console.log(`    ${c('dim', 'Создание:')} cp .env.example .env`);
  }

  // Result
  console.log('\n' + '─'.repeat(44));
  if (criticalOk) {
    console.log(c('green', '  ✓ Критические зависимости установлены!'));
    if (!allOk) {
      console.log(c('yellow', '  ⚠ Некоторые опциональные компоненты отсутствуют.'));
    }
    console.log(c('green', '\n  Готов к запуску: node jarvis-launcher.js start\n'));
  } else {
    console.log(c('red', '  ✗ Критические зависимости не установлены!'));
    console.log(c('yellow', '  Установите недостающие компоненты и повторите.\n'));
    process.exit(1);
  }
}

// === Start ===

async function start() {
  console.log(c('cyan', '\n  J.A.R.V.I.S. Launcher\n'));

  // Already running?
  const pid = isRunning();
  if (pid) {
    console.log(c('yellow', `  ⚠ Сервер уже запущен (PID ${pid})`));
    const serverInfo = await checkServer();
    if (serverInfo) {
      console.log(c('green', `  ✓ Отвечает на http://localhost:${PORT}`));
      console.log(c('green', `  Инструментов: ${serverInfo.tools}, моделей: ${serverInfo.models?.length || 0}`));
      openBrowser(`http://localhost:${PORT}`);
      console.log(c('green', `  ✓ Браузер открыт\n`));
    }
    return;
  }

  // Check Node.js
  if (!checkCommand('node')) {
    console.log(c('red', '  ✗ Node.js не найден. Установите: brew install node'));
    process.exit(1);
  }

  // Check node_modules
  if (!existsSync(join(ROOT, 'node_modules'))) {
    console.log(c('yellow', '  ⚠ node_modules не найдены. Устанавливаю...'));
    try {
      execFileSync('npm', ['install'], { cwd: ROOT, stdio: 'inherit' });
      console.log(c('green', '  ✓ Зависимости установлены'));
    } catch {
      console.log(c('red', '  ✗ Ошибка установки зависимостей'));
      process.exit(1);
    }
  }

  // Start Ollama if not running
  console.log(c('dim', '  Проверка Ollama...'));
  let ollama = await checkOllama();
  if (!ollama.running) {
    console.log(c('yellow', '  ⚠ Ollama не запущена. Запускаю...'));
    try {
      spawn('open', ['-a', 'Ollama'], { detached: true, stdio: 'ignore' }).unref();
      for (let i = 0; i < 15; i++) {
        await sleep(2000);
        ollama = await checkOllama();
        if (ollama.running) break;
        process.stdout.write(c('dim', '.'));
      }
      console.log();
    } catch {
      console.log(c('red', '  ✗ Не удалось запустить Ollama'));
    }
  }

  if (ollama.running) {
    console.log(c('green', `  ✓ Ollama: ${ollama.models.length} моделей`));
  } else {
    console.log(c('yellow', '  ⚠ Ollama недоступна — работаю без LLM'));
  }

  // Start server
  console.log(c('dim', `  Запуск сервера на порту ${PORT}...`));

  const logFd = existsSync(LOG_FILE) ? writeFileSync(LOG_FILE, '') : null;
  const logStream = await openLogStream();

  const child = spawn('node', ['index.js'], {
    cwd: ROOT,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
  });

  // Write PID
  writeFileSync(PID_FILE, String(child.pid));

  // Pipe output to log file and console
  child.stdout.on('data', (data) => {
    const text = data.toString().trim();
    if (text) {
      logStream.write(text + '\n');
      if (process.env.JARVIS_VERBOSE) console.log(c('dim', `  [log] ${text}`));
    }
  });

  child.stderr.on('data', (data) => {
    const text = data.toString().trim();
    if (text) {
      logStream.write(`[stderr] ${text}\n`);
      if (process.env.JARVIS_VERBOSE) console.log(c('red', `  [err] ${text}`));
    }
  });

  child.on('exit', (code) => {
    try { unlinkSync(PID_FILE); } catch {}
    if (code === 0 || code === null) {
      console.log(c('dim', '  Сервер остановлен.'));
    } else {
      console.log(c('red', `  Сервер завершился с кодом ${code}`));
    }
  });

  // Wait for server to be ready
  let ready = false;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    const info = await checkServer();
    if (info) {
      ready = true;
      break;
    }
    process.stdout.write(c('dim', '.'));
  }
  console.log();

  if (ready) {
    const info = await checkServer();
    console.log(c('green', `\n  ✓ J.A.R.V.I.S. запущен!`));
    console.log(c('cyan', `  🌐 http://localhost:${PORT}`));
    console.log(c('dim', `  Инструментов: ${info.tools}`));
    console.log(c('dim', `  Ollama: ${info.online ? '✓' : '✗'}`));
    console.log(c('dim', `  PID: ${child.pid}`));
    console.log(c('dim', `  Логи: ${LOG_FILE}`));

    openBrowser(`http://localhost:${PORT}`);
    console.log(c('green', '  ✓ Браузер открыт'));

    showNotification('J.A.R.V.I.S.', 'Запущен и готов к работе, сэр.');

    console.log(c('dim', '\n  Ctrl+C для остановки.\n'));

    // Keep process alive
    process.on('SIGINT', () => {
      console.log(c('yellow', '\n  Остановка сервера...'));
      try { child.kill('SIGTERM'); } catch {}
      try { unlinkSync(PID_FILE); } catch {}
      process.exit(0);
    });

    process.on('SIGTERM', () => {
      try { child.kill('SIGTERM'); } catch {}
      process.exit(0);
    });

  } else {
    console.log(c('red', '\n  ✗ Сервер не ответил за 30 секунд'));
    console.log(c('dim', `  Проверьте логи: ${LOG_FILE}`));
    try { child.kill('SIGTERM'); } catch {}
    try { unlinkSync(PID_FILE); } catch {}
    process.exit(1);
  }
}

// === Stop ===

function stop() {
  const pid = isRunning();
  if (!pid) {
    console.log(c('yellow', '  Сервер не запущен.'));
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
    try { unlinkSync(PID_FILE); } catch {}
    console.log(c('green', `  ✓ Сервер остановлен (PID ${pid})`));
    showNotification('J.A.R.V.I.S.', 'Остановлен.');
  } catch {
    console.log(c('red', `  ✗ Не удалось остановить процесс ${pid}`));
    try { unlinkSync(PID_FILE); } catch {}
  }
}

// === Status ===

async function status() {
  console.log(c('cyan', '\n  J.A.R.V.I.S. — Статус\n'));

  const pid = isRunning();
  if (!pid) {
    console.log(c('red', '  ● Сервер: ОСТАНОВЛЕН'));
  } else {
    console.log(c('green', `  ● Сервер: ЗАПУЩЕН (PID ${pid})`));
  }

  const serverInfo = await checkServer();
  if (serverInfo) {
    console.log(c('green', `  ● HTTP: http://localhost:${PORT} ✓`));
    console.log(c('dim', `    Инструментов: ${serverInfo.tools}`));
    console.log(c('dim', `    История: ${serverInfo.history} реплик`));
    console.log(c('dim', `    Автопилот: ${serverInfo.state?.autopilotActive ? 'активен' : 'нет'}`));
  } else {
    console.log(c('red', `  ● HTTP: не отвечает`));
  }

  const ollama = await checkOllama();
  if (ollama.running) {
    console.log(c('green', `  ● Ollama: ✓ (${ollama.models.length} моделей)`));
    for (const m of ollama.models) {
      console.log(c('dim', `    • ${m}`));
    }
  } else {
    console.log(c('red', '  ● Ollama: не запущена'));
  }

  const sidecars = [];
  try {
    const sttRes = await fetch('http://localhost:9100/health', { signal: AbortSignal.timeout(1000) });
    if (sttRes.ok) sidecars.push('STT ✓');
  } catch {}
  try {
    const ttsRes = await fetch('http://localhost:9101/health', { signal: AbortSignal.timeout(1000) });
    if (ttsRes.ok) sidecars.push('TTS ✓');
  } catch {}
  console.log(c('dim', `  ● Sidecars: ${sidecars.join(', ') || 'не запущены'}`));

  console.log();
}

// === Restart ===

async function restart() {
  console.log(c('yellow', '  Перезапуск J.A.R.V.I.S....'));
  stop();
  await sleep(2000);
  await start();
}

// === Logs ===

function logs() {
  if (!existsSync(LOG_FILE)) {
    console.log(c('yellow', '  Лог-файл не найден. Сервер ещё не запускался.'));
    return;
  }
  try {
    execFileSync('tail', ['-f', LOG_FILE], { stdio: 'inherit' });
  } catch {}
}

// === Autostart ===

function autostart() {
  const label = 'com.jarvis.assistant';
  const plistDir = join(homedir(), 'Library', 'LaunchAgents');
  const plistPath = join(plistDir, `${label}.plist`);
  const appPath = join(ROOT, 'Jarvis.app');

  if (!existsSync(appPath)) {
    console.log(c('red', '  Jarvis.app не найден. Запустите setup сначала.'));
    return;
  }

  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${label}</string>
    <key>ProgramArguments</key>
    <array>
        <string>open</string>
        <string>-a</string>
        <string>${appPath}</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <false/>
</dict>
</plist>`;

  try {
    mkdirSync(plistDir, { recursive: true });
    writeFileSync(plistPath, plist, 'utf8');
    console.log(c('green', '  ✓ Автозапуск добавлен!'));
    console.log(c('dim', `  Файл: ${plistPath}`));
    console.log(c('dim', '  Jarvis будет запускаться при входе в систему.'));
    console.log(c('dim', '\n  Удалить автозапуск:'));
    console.log(c('dim', `    rm ${plistPath}`));
  } catch (err) {
    console.log(c('red', `  ✗ Ошибка: ${err.message}`));
  }
}

function removeAutostart() {
  const plistPath = join(homedir(), 'Library', 'LaunchAgents', 'com.jarvis.assistant.plist');
  if (existsSync(plistPath)) {
    unlinkSync(plistPath);
    console.log(c('green', '  ✓ Автозапуск удалён.'));
  } else {
    console.log(c('yellow', '  Автозапуск не был настроен.'));
  }
}

// === Helpers ===

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function openLogStream() {
  const fs = await import('node:fs');
  return fs.createWriteStream(LOG_FILE, { flags: 'a' });
}

// === Menu (interactive mode) ===

async function menu() {
  const actions = ['start', 'stop', 'status', 'restart', 'setup', 'logs', 'autostart', 'exit'];
  const labels = [
    'Запустить Jarvis',
    'Остановить',
    'Показать статус',
    'Перезапустить',
    'Проверить зависимости',
    'Просмотр логов',
    'Добавить в автозапуск',
    'Выход',
  ];

  try {
    const choice = execFileSync('osascript', ['-e', `
      choose from list {${labels.map(l => `"${l}"`).join(',')}}
      with title "J.A.R.V.I.S."
      with prompt "Выберите действие:"
      default items {"Запустить Jarvis"}
    `], { encoding: 'utf8' }).trim();

    if (!choice || choice === 'false') return;

    const idx = labels.indexOf(choice);
    if (idx < 0 || idx === labels.length - 1) return;

    const action = actions[idx];
    await runCommand(action);
  } catch {
    // Fallback to CLI
    console.log(c('cyan', '\n  Использование:'));
    console.log(c('dim', '  node jarvis-launcher.js [start|stop|status|restart|setup|logs|autostart]\n'));
  }
}

async function runCommand(cmd) {
  switch (cmd) {
    case 'start': await start(); break;
    case 'app': await startElectron(); break;
    case 'stop': stop(); break;
    case 'status': await status(); break;
    case 'restart': await restart(); break;
    case 'setup': await setup(); break;
    case 'logs': logs(); break;
    case 'autostart': autostart(); break;
    case 'remove-autostart': removeAutostart(); break;
    case 'menu': await menu(); break;
    default:
      console.log(c('cyan', '\n  J.A.R.V.I.S. Launcher\n'));
      console.log(c('dim', '  Использование:'));
      console.log('    node jarvis-launcher.js              Интерактивное меню');
      console.log('    node jarvis-launcher.js app          Запуск в отдельном окне (Electron)');
      console.log('    node jarvis-launcher.js start         Запуск сервера + браузер');
      console.log('    node jarvis-launcher.js stop          Остановка сервера');
      console.log('    node jarvis-launcher.js status        Статус');
      console.log('    node jarvis-launcher.js restart       Перезапуск');
      console.log('    node jarvis-launcher.js setup         Проверка зависимостей');
      console.log('    node jarvis-launcher.js logs          Логи (tail -f)');
      console.log('    node jarvis-launcher.js autostart     Автозапуск при входе');
      console.log('    node jarvis-launcher.js remove-autostart  Удалить автозапуск');
      console.log();
  }
}

// === Electron desktop app ===

async function startElectron() {
  console.log(c('cyan', '\n  J.A.R.V.I.S. — Desktop App\n'));

  // Check electron
  if (!existsSync(join(ROOT, 'node_modules', 'electron'))) {
    console.log(c('yellow', '  ⚠ Electron не установлен. Устанавливаю...'));
    try {
      execFileSync('npm', ['install', '--save-dev', 'electron'], { cwd: ROOT, stdio: 'inherit' });
    } catch {
      console.log(c('red', '  ✗ Не удалось установить Electron'));
      console.log(c('dim', '  Запуск: npm install --save-dev electron'));
      return;
    }
  }

  // Kill existing server
  const pid = isRunning();
  if (pid) {
    try { process.kill(pid, 'SIGTERM'); } catch {}
    try { unlinkSync(PID_FILE); } catch {}
    await sleep(2000);
  }

  // Kill stale processes
  for (const port of [3000, 9100, 9101]) {
    try {
      const pids = execFileSync('bash', ['-c', `lsof -ti:${port} 2>/dev/null`], { encoding: 'utf8' }).trim();
      if (pids) execFileSync('bash', ['-c', `echo "${pids}" | xargs kill -9 2>/dev/null`]);
    } catch {}
  }
  await sleep(1000);

  // Start Ollama if needed
  let ollama = await checkOllama();
  if (!ollama.running) {
    console.log(c('yellow', '  ⚠ Ollama не запущена. Запускаю...'));
    try { spawn('open', ['-a', 'Ollama'], { detached: true, stdio: 'ignore' }).unref(); } catch {}
    for (let i = 0; i < 10; i++) {
      await sleep(2000);
      ollama = await checkOllama();
      if (ollama.running) break;
    }
  }
  console.log(c('green', `  ✓ Ollama: ${ollama.running ? 'OK' : 'недоступна'}`));

  // Launch Electron
  console.log(c('dim', '  Запуск Electron...'));
  const electronPath = join(ROOT, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron');
  const electronBin = existsSync(electronPath) ? electronPath : 'npx';

  const child = spawn(electronBin, electronBin === 'npx' ? ['electron', '.'] : ['.'], {
    cwd: ROOT,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  writeFileSync(PID_FILE, String(child.pid));

  child.stdout.on('data', (data) => {
    const text = data.toString().trim();
    if (text) console.log(c('dim', `  ${text}`));
  });

  child.stderr.on('data', (data) => {
    const text = data.toString().trim();
    if (text) console.error(c('red', `  ${text}`));
  });

  child.on('exit', (code) => {
    try { unlinkSync(PID_FILE); } catch {}
    console.log(c('dim', `\n  Electron закрыт (код ${code}).`));
    // Also kill the server if it's still running
    for (const port of [3000, 9100, 9101]) {
      try {
        const pids = execFileSync('bash', ['-c', `lsof -ti:${port} 2>/dev/null`], { encoding: 'utf8' }).trim();
        if (pids) execFileSync('bash', ['-c', `echo "${pids}" | xargs kill -9 2>/dev/null`]);
      } catch {}
    }
  });

  showNotification('J.A.R.V.I.S.', 'Запущен в отдельном окне, сэр.');
  console.log(c('green', '  ✓ Desktop окно открыто\n'));
  console.log(c('dim', '  Ctrl+C для выхода.\n'));

  process.on('SIGINT', () => {
    try { child.kill('SIGTERM'); } catch {}
    process.exit(0);
  });
}

// === Main ===

const command = process.argv[2] || 'menu';
runCommand(command);
