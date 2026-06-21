const { app, BrowserWindow, shell, Menu, Tray, nativeImage, session } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const fs = require('fs');

const SERVER_PORT = process.env.PORT || 3000;
const SERVER_URL = `http://localhost:${SERVER_PORT}`;
const PROJECT_ROOT = path.resolve(__dirname);

let mainWindow = null;
let tray = null;
let serverProcess = null;
let serverReady = false;
let restartTimer = null;
let restartAttempts = 0;
const MAX_RESTART_ATTEMPTS = 6;

// === Поиск node ===

function findNode() {
  const paths = [
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    '/usr/bin/node',
  ];
  const home = process.env.HOME || '/tmp';
  const nvmDir = path.join(home, '.nvm/versions/node');
  if (fs.existsSync(nvmDir)) {
    try {
      const versions = fs.readdirSync(nvmDir).sort().reverse();
      for (const v of versions) {
        const nodePath = path.join(nvmDir, v, 'bin/node');
        if (fs.existsSync(nodePath)) paths.unshift(nodePath);
      }
    } catch {}
  }
  for (const p of paths) {
    if (fs.existsSync(p)) return p;
  }
  return 'node';
}

// === Запуск сервера с авто-перезапуском ===

function startServer() {
  return new Promise((resolve, reject) => {
    const nodeBin = findNode();

    serverProcess = spawn(nodeBin, ['index.js'], {
      cwd: PROJECT_ROOT,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    serverProcess.stdout.on('data', (data) => {
      const text = data.toString().trim();
      if (text) console.log(`[server] ${text}`);
    });

    serverProcess.stderr.on('data', (data) => {
      const text = data.toString().trim();
      if (text) console.error(`[server] ${text}`);
    });

    serverProcess.on('exit', (code, signal) => {
      console.log(`[server] exited: code=${code} signal=${signal}`);
      serverProcess = null;
      serverReady = false;

      // Авто-перезапуск с экспоненциальным backoff и лимитом попыток.
      if (!app.isQuitting) {
        if (restartAttempts >= MAX_RESTART_ATTEMPTS) {
          console.error('[electron] Сервер постоянно падает — авто-перезапуск остановлен.');
          if (tray) tray.setToolTip('J.A.R.V.I.S. — сервер не запускается');
          return;
        }
        const delay = Math.min(30000, 2000 * Math.pow(2, restartAttempts));
        restartAttempts++;
        console.log(`[electron] Авто-перезапуск через ${delay}ms (попытка ${restartAttempts}/${MAX_RESTART_ATTEMPTS})...`);
        restartTimer = setTimeout(() => {
          startServer().then(() => {
            console.log('[electron] Server restarted');
            if (mainWindow) {
              mainWindow.webContents.reload();
            }
          }).catch(() => {});
        }, delay);
      }
    });

    serverProcess.on('error', (err) => {
      console.error('[server] spawn error:', err.message);
    });

    // Ждём готовности
    let attempts = 0;
    const maxAttempts = 40;
    const checkInterval = setInterval(() => {
      const req = http.get(`${SERVER_URL}/api/health`, (res) => {
        if (res.statusCode === 200) {
          clearInterval(checkInterval);
          serverReady = true;
          restartAttempts = 0; // успешный старт — сбрасываем счётчик попыток
          updateTray();
          resolve();
        }
      });
      req.on('error', () => {
        attempts++;
        if (attempts >= maxAttempts) {
          clearInterval(checkInterval);
          reject(new Error('Server did not start in time'));
        }
      });
      req.setTimeout(2000, () => req.destroy());
    }, 1000);
  });
}

// === Создание окна ===

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    return;
  }

  const { width, height } = require('electron').screen.getPrimaryDisplay().workAreaSize;

  mainWindow = new BrowserWindow({
    width: 480,
    height: 720,
    minWidth: 360,
    minHeight: 500,
    x: width - 500,
    y: 50,
    frame: true,
    transparent: false,
    titleBarStyle: 'hiddenInset',
    // Нативный полноэкранный/развёрнутый режим ломал вёрстку (чат уезжал из
    // видимой области) — отключаем. Окно остаётся перемещаемым и ресайзится.
    fullscreenable: false,
    maximizable: false,
    resizable: true,
    backgroundColor: '#0a0a0f',
    icon: path.join(PROJECT_ROOT, 'Jarvis.app/Contents/Resources/icon.icns'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'electron-preload.cjs'),
      // Не «засыпать» рендер, когда окно скрыто — иначе фоновое
      // прослушивание микрофона останавливается.
      backgroundThrottling: false,
    },
  });

  // Двойной клик по перетаскиваемой шапке на macOS пытался развернуть окно —
  // глушим зум, чтобы не повторялся баг с фуллскрином.
  mainWindow.on('maximize', () => mainWindow.unmaximize());
  mainWindow.on('enter-full-screen', () => mainWindow.setFullScreen(false));

  mainWindow.loadURL(SERVER_URL);

  // Внешние ссылки — в браузер
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://localhost')) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Авто-перезагрузка при краше рендера
  mainWindow.webContents.on('render-process-gone', (event, details) => {
    console.error('[electron] renderer crashed:', details.reason);
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.reload();
      }
    }, 1000);
  });

  // Скрытие вместо закрытия
  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
      return false;
    }
  });
}

// === Tray ===

function createTray() {
  try {
    const iconPath = path.join(PROJECT_ROOT, 'Jarvis.app/Contents/Resources/icon.icns');
    const icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) return;

    tray = new Tray(icon.resize({ width: 18, height: 18 }));
    tray.setToolTip('J.A.R.V.I.S.');

    tray.on('click', () => {
      if (mainWindow) {
        if (mainWindow.isVisible()) mainWindow.hide();
        else mainWindow.show();
      }
    });
  } catch (err) {
    console.error('[tray] error:', err.message);
  }
}

function updateTray() {
  if (!tray) return;
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Показать окно', click: () => { if (mainWindow) mainWindow.show(); } },
    { type: 'separator' },
    { label: serverReady ? '● Активен' : '○ Запуск...', enabled: false },
    { type: 'separator' },
    { label: 'Перезапустить', click: () => {
      if (serverProcess) { try { serverProcess.kill('SIGTERM'); } catch {} }
    }},
    { label: 'Открыть в браузере', click: () => shell.openExternal(SERVER_URL) },
    { type: 'separator' },
    { label: 'Выход', click: () => { app.isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(contextMenu);
}

// === Меню ===

function createMenu() {
  const template = [
    {
      label: 'J.A.R.V.I.S.',
      submenu: [
        { label: 'О программе', role: 'about' },
        { type: 'separator' },
        { label: 'Перезапустить сервер', click: () => {
          if (serverProcess) { try { serverProcess.kill('SIGTERM'); } catch {} }
        }},
        { label: 'Перезагрузить окно', click: () => {
          if (mainWindow) mainWindow.webContents.reload();
        }},
        { type: 'separator' },
        { label: 'Скрыть', role: 'hide' },
        { label: 'Скрыть остальные', role: 'hideOthers' },
        { type: 'separator' },
        { label: 'Выход', accelerator: 'Cmd+Q', click: () => { app.isQuitting = true; app.quit(); } },
      ],
    },
    {
      label: 'Правка',
      submenu: [
        { label: 'Отменить', role: 'undo' },
        { label: 'Повторить', role: 'redo' },
        { type: 'separator' },
        { label: 'Вырезать', role: 'cut' },
        { label: 'Копировать', role: 'copy' },
        { label: 'Вставить', role: 'paste' },
        { label: 'Выделить всё', role: 'selectAll' },
      ],
    },
    {
      label: 'Вид',
      submenu: [
        { label: 'Перезагрузить', role: 'reload' },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// === Жизненный цикл ===

app.whenReady().then(async () => {
  console.log('[electron] Starting J.A.R.V.I.S...');

  // Авто-разрешение микрофона для локального интерфейса (push-to-talk + фоновое
  // прослушивание). Запросы с других origin отклоняем.
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    const url = wc.getURL() || '';
    const allowed = permission === 'media' || permission === 'audioCapture';
    cb(allowed && url.startsWith(SERVER_URL));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => {
    return (permission === 'media' || permission === 'audioCapture')
      && String(origin).startsWith(SERVER_URL);
  });

  createTray();
  createMenu();

  try {
    await startServer();
    console.log('[electron] Server ready');
  } catch (err) {
    console.error('[electron] Server failed:', err.message);
  }

  // Окно всегда создаём — даже если сервер не сразу готов
  createWindow();

  app.dock?.show();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  } else {
    mainWindow?.show();
  }
});

app.on('before-quit', () => {
  app.isQuitting = true;
  if (restartTimer) clearTimeout(restartTimer);
  if (serverProcess) {
    try { serverProcess.kill('SIGTERM'); } catch {}
  }
});
