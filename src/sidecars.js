import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { STT_SERVER_PORT, TTS_SERVER_PORT } from './config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(__dirname);

const sidecars = new Map();

export function startSidecar(name, scriptPath, port, env = {}) {
  if (sidecars.has(name)) {
    const existing = sidecars.get(name);
    if (existing.proc && !existing.proc.killed) return existing.proc;
  }

  if (!existsSync(scriptPath)) {
    console.warn(`[sidecar] ${name}: script not found at ${scriptPath}`);
    return null;
  }

  console.log(`[sidecar] Starting ${name} on port ${port}...`);
  const proc = spawn('python3', [scriptPath], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  proc.stdout?.on('data', (data) => {
    const text = data.toString().trim();
    if (text) console.log(`[sidecar:${name}] ${text}`);
  });

  proc.stderr?.on('data', (data) => {
    const text = data.toString().trim();
    if (text) console.error(`[sidecar:${name}] ${text}`);
  });

  proc.on('exit', (code) => {
    console.log(`[sidecar] ${name} exited with code ${code}`);
    sidecars.delete(name);
  });

  sidecars.set(name, { proc, port });
  return proc;
}

export function startSTT() {
  return startSidecar('stt', join(ROOT, 'sidecars', 'stt_server.py'), STT_SERVER_PORT, {
    STT_SERVER_PORT: String(STT_SERVER_PORT),
  });
}

export function startTTS() {
  return startSidecar('tts', join(ROOT, 'sidecars', 'tts_server.py'), TTS_SERVER_PORT, {
    TTS_SERVER_PORT: String(TTS_SERVER_PORT),
  });
}

export function stopSidecar(name) {
  const s = sidecars.get(name);
  if (s?.proc) {
    try { s.proc.kill('SIGTERM'); } catch {}
  }
  sidecars.delete(name);
}

export function stopAll() {
  for (const name of sidecars.keys()) {
    stopSidecar(name);
  }
}

export async function waitForSidecar(name, timeoutMs = 30000) {
  const s = sidecars.get(name);
  if (!s) return false;

  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://localhost:${s.port}/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, 1000));
  }
  return false;
}

export function listSidecars() {
  return [...sidecars.keys()];
}
