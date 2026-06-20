import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readdirSync, copyFileSync, unlinkSync, mkdirSync, renameSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';

import {
  PACK_DIR, PIPER_MODEL, SOUNDBOARD, TTS_USE_SAY_ONLY,
  TTS_SAY_VOICE, TTS_SAY_RATE, TTS_TRIM_SILENCE,
  TTS_SERVER_PORT, XTTS_TEMPERATURE, XTTS_LENGTH_PENALTY, XTTS_SPEED,
} from './config.js';

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(__dirname);
const TTS_CACHE_DIR = join(ROOT, '.tts_cache');

const _ttsCache = new Map();
let _playingProc = null;
let _speakAbort = false;

// === Cache ===

function cacheKey(text) {
  return createHash('md5').update(text, 'utf8').digest('hex');
}

function loadCacheIndex() {
  try {
    mkdirSync(TTS_CACHE_DIR, { recursive: true });
    for (const f of readdirSync(TTS_CACHE_DIR)) {
      if (f.endsWith('.wav')) {
        _ttsCache.set(f.slice(0, -4), join(TTS_CACHE_DIR, f));
      }
    }
    console.log(`[tts] Cache: ${_ttsCache.size} files`);
  } catch {}
}

loadCacheIndex();

function getCached(text) {
  const key = cacheKey(text);
  const path = _ttsCache.get(key);
  if (path && existsSync(path)) return path;
  return null;
}

function putCache(text, wavPath) {
  if (text.length > 200) return;
  const key = cacheKey(text);
  const cachedPath = join(TTS_CACHE_DIR, key + '.wav');
  try {
    mkdirSync(TTS_CACHE_DIR, { recursive: true });
    copyFileSync(wavPath, cachedPath);
    _ttsCache.set(key, cachedPath);
  } catch {}
}

// === Playback ===

export function stopSpeaking() {
  _speakAbort = true;
  if (_playingProc && _playingProc.pid) {
    try { _playingProc.kill('SIGKILL'); } catch {}
  }
  _playingProc = null;
}

async function play(path) {
  return new Promise((resolve) => {
    _speakAbort = false;
    _playingProc = spawn('afplay', [path], { stdio: 'ignore' });
    _playingProc.on('exit', () => {
      _playingProc = null;
      resolve(!_speakAbort);
    });
    _playingProc.on('error', () => {
      _playingProc = null;
      resolve(false);
    });
  });
}

async function playClip(fname) {
  const path = join(PACK_DIR, fname);
  if (existsSync(path)) {
    console.log(`[tts] soundboard: ${fname}`);
    return play(path);
  }
  return false;
}

async function playSay(text) {
  return new Promise((resolve) => {
    _speakAbort = false;
    const args = ['say'];
    if (TTS_SAY_VOICE) args.push('-v', TTS_SAY_VOICE);
    if (TTS_SAY_RATE) args.push('-r', String(TTS_SAY_RATE));
    args.push(text);
    _playingProc = spawn(args[0], args.slice(1), { stdio: 'ignore' });
    _playingProc.on('exit', () => {
      _playingProc = null;
      resolve(!_speakAbort);
    });
    _playingProc.on('error', () => {
      _playingProc = null;
      resolve(false);
    });
  });
}

// === Silence trimming ===

async function trimSilence(wavPath) {
  const tmp = wavPath + '.trim.wav';
  try {
    await execFileAsync('sox', [wavPath, tmp, 'silence', '1', '0.1', '0.1%', 'reverse', 'silence', '1', '0.1', '0.1%', 'reverse'], { timeout: 10000 });
    try { renameSync(tmp, wavPath); } catch {}
    return;
  } catch {}
  try {
    await execFileAsync('ffmpeg', ['-y', '-i', wavPath, '-af',
      'silenceremove=start=1:duration=0.1:threshold=-50dB,areverse,silenceremove=start=1:duration=0.1:threshold=-50dB,areverse',
      tmp], { timeout: 10000 });
    try { renameSync(tmp, wavPath); } catch {}
  } catch {}
}

// === XTTS voice cloning via sidecar ===
// Sidecar tries XTTS first, falls back to Piper automatically.
// We always request "xtts" engine — the sidecar handles fallback.

let _sidecarReady = false;

async function checkSidecar() {
  if (_sidecarReady) return true;
  try {
    const res = await fetch(`http://localhost:${TTS_SERVER_PORT}/health`, {
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) {
      _sidecarReady = true;
      return true;
    }
  } catch {}
  return false;
}

async function xttsSpeak(text) {
  const tmpPath = join(tmpdir(), `jarvis_xtts_${Date.now()}.wav`);
  try {
    console.log(`[tts] XTTS: "${text.slice(0, 50)}"`);
    const res = await fetch(`http://localhost:${TTS_SERVER_PORT}/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, engine: 'xtts' }),
      signal: AbortSignal.timeout(60000),
    });

    if (!res.ok) throw new Error(`sidecar returned ${res.status}`);

    const buffer = Buffer.from(await res.arrayBuffer());
    writeFileSync(tmpPath, buffer);

    if (TTS_TRIM_SILENCE) await trimSilence(tmpPath);
    await play(tmpPath);
    if (text.length <= 200) putCache(text, tmpPath);
  } finally {
    try { unlinkSync(tmpPath); } catch {}
  }
}

// === Piper TTS (via sidecar or subprocess) ===

async function piperSpeak(text) {
  const tmpPath = join(tmpdir(), `jarvis_piper_${Date.now()}.wav`);
  try {
    // Try sidecar first
    try {
      const res = await fetch(`http://localhost:${TTS_SERVER_PORT}/synthesize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, engine: 'piper' }),
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) {
        const buffer = Buffer.from(await res.arrayBuffer());
        writeFileSync(tmpPath, buffer);
        if (TTS_TRIM_SILENCE) await trimSilence(tmpPath);
        await play(tmpPath);
        if (text.length <= 200) putCache(text, tmpPath);
        return;
      }
    } catch {}

    // Fallback: direct subprocess
    console.log(`[tts] Piper (subprocess): "${text.slice(0, 50)}"`);
    await execFileAsync('python3', ['-m', 'piper', '-m', PIPER_MODEL, '-f', tmpPath], {
      input: text,
      timeout: 30000,
    });
    if (TTS_TRIM_SILENCE) await trimSilence(tmpPath);
    await play(tmpPath);
    if (text.length <= 200) putCache(text, tmpPath);
  } finally {
    try { unlinkSync(tmpPath); } catch {}
  }
}

// === Fuzzy soundboard match ===

function fuzzySoundboard(text) {
  const low = text.trim().toLowerCase().replace(/[.,!?;:]+$/g, '');

  // Exact match
  if (SOUNDBOARD[low]) return SOUNDBOARD[low];

  // Contains match (phrase is substring of text)
  for (const [phrase, clip] of Object.entries(SOUNDBOARD)) {
    if (low === phrase || low.startsWith(phrase) || phrase.startsWith(low)) {
      return clip;
    }
  }

  // Keyword-based matching
  if (low.includes('к вашим услугам')) return 'К вашим услугам сэр.wav';
  if (low.includes('доброе утро')) return 'Доброе утро.wav';
  if (low === 'да' || low === 'есть' || low === 'готово') {
    if (low === 'да') return 'Да сэр.wav';
    if (low === 'есть') return 'Есть.wav';
    if (low === 'готово') return 'Запрос выполнен сэр.wav';
  }
  if (low.includes('поздравляю')) return 'Поздравляю сэр.wav';
  if (low.includes('загружаю')) return 'Загружаю сэр.wav';
  if (low.includes('как пожелаете')) return 'Как пожелаете .wav';

  return null;
}

// === Main speak function ===
// Chain: Soundboard (real JARVIS voice) → Cache → XTTS (voice clone via sidecar) → Piper → say

export async function speak(text) {
  if (!text || !text.trim()) return;

  // 1. Soundboard — exact/fuzzy match → real JARVIS voice clip
  const clip = fuzzySoundboard(text);
  if (clip) {
    const played = await playClip(clip);
    if (played) return;
  }

  // 2. Check cache (previously synthesized)
  const cached = getCached(text);
  if (cached) {
    console.log(`[tts] cache: "${text.slice(0, 40)}"`);
    await play(cached);
    return;
  }

  // 3. Say-only mode — instant macOS voice
  if (TTS_USE_SAY_ONLY) {
    await playSay(text);
    return;
  }

  // 4. XTTS voice cloning via sidecar (sidecar falls back to Piper if XTTS not loaded)
  if (await checkSidecar()) {
    try {
      await xttsSpeak(text);
      return;
    } catch (err) {
      console.warn('[tts] sidecar failed, trying Piper direct:', err.message);
    }
  }

  // 5. Piper TTS direct
  try {
    await piperSpeak(text);
    return;
  } catch (err) {
    console.warn('[tts] Piper failed:', err.message);
  }

  // 6. Fallback: macOS say
  await playSay(text);
}

let _speakPromise = null;

export async function speakAsync(text) {
  stopSpeaking();
  _speakPromise = speak(text);
  return _speakPromise;
}

export async function waitSpeaking(timeout) {
  if (_speakPromise) {
    await Promise.race([
      _speakPromise,
      new Promise(r => setTimeout(r, timeout)),
    ]);
  }
}

// === Streaming speak (parallel synthesis) ===

export async function speakStreamingParallel(sentences) {
  if (!sentences.length) return;

  if (TTS_USE_SAY_ONLY) {
    for (const s of sentences) {
      if (s.trim()) await playSay(s);
    }
    return;
  }

  const hasSidecar = await checkSidecar();

  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i].trim();
    if (!s) continue;

    // Start synthesizing next sentence in background
    let nextPromise = null;
    if (hasSidecar && i + 1 < sentences.length) {
      const next = sentences[i + 1].trim();
      if (next && !getCached(next) && !fuzzySoundboard(next)) {
        nextPromise = synthesizeOnly(next).catch(() => null);
      }
    }

    // Play current sentence
    const clip = fuzzySoundboard(s);
    if (clip) {
      await playClip(clip);
    } else {
      const cached = getCached(s);
      if (cached) {
        await play(cached);
      } else {
        try {
          if (hasSidecar) {
            await xttsSpeak(s);
          } else {
            await piperSpeak(s);
          }
        } catch {
          await playSay(s);
        }
      }
    }

    // Wait for next synthesis
    if (nextPromise) await nextPromise;
  }
}

// Synthesize without playing (for pregeneration)
async function synthesizeOnly(text) {
  if (getCached(text)) return getCached(text);

  const tmpPath = join(tmpdir(), `jarvis_pre_${Date.now()}.wav`);
  try {
    const res = await fetch(`http://localhost:${TTS_SERVER_PORT}/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, engine: 'xtts' }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    writeFileSync(tmpPath, buffer);
    if (TTS_TRIM_SILENCE) await trimSilence(tmpPath);
    putCache(text, tmpPath);
    return getCached(text);
  } catch {
    return null;
  } finally {
    try { unlinkSync(tmpPath); } catch {}
  }
}

// === Pregeneration of common phrases ===

const PREGENERATE_PHRASES = [
  'Да, сэр?',
  'Готово, сэр.',
  'Всегда к вашим услугам, сэр.',
  'Одну минуту, сэр.',
  'Как пожелаете, сэр.',
  'Слушаю вас, сэр.',
  'Понял, сэр.',
  'Хорошо, сэр.',
  'Принято, сэр.',
  'Разумеется, сэр.',
  'Сэр, таймер завершён.',
  'Сэр, напоминание.',
  'Не удалось выполнить, сэр.',
  'Открываю, сэр.',
  'Громкость изменена.',
];

let _pregenerated = false;

export async function pregenerate() {
  if (_pregenerated || TTS_USE_SAY_ONLY) return;
  _pregenerated = true;

  if (!(await checkSidecar())) {
    console.log('[tts] Sidecar not available, skipping pregeneration');
    return;
  }

  console.log('[tts] Pregenerating JARVIS phrases (XTTS voice clone)...');
  let count = 0;
  for (const phrase of PREGENERATE_PHRASES) {
    if (getCached(phrase)) continue;
    if (fuzzySoundboard(phrase)) continue;
    try {
      await synthesizeOnly(phrase);
      count++;
      console.log(`[tts] pregenerated: "${phrase}"`);
    } catch {
      // skip
    }
  }
  if (count > 0) {
    console.log(`[tts] Pregenerated ${count} phrases`);
  }
}

// === Voices list ===

export async function listVoices() {
  try {
    const { stdout } = await execFileAsync('say', ['-v', '?']);
    return stdout
      .split('\n')
      .filter(l => l.includes('ru'))
      .map(l => l.trim().split(/\s+/)[0]);
  } catch {
    return ['Milena', 'Yuna', 'Milena_Enhanced'];
  }
}

export function isSpeaking() {
  return _playingProc !== null;
}

export function getCacheCount() {
  return _ttsCache.size;
}
