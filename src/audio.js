import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { existsSync, unlinkSync, writeFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';

import {
  FS, MAX_UTTERANCE_SEC, SILENCE_SEC, WAKE_WORDS,
  WHISPER_MODEL, WHISPER_LANG, STT_HINT, WHISPER_BEAM_SIZE,
  WAKE_FAST_MODEL, DEBUG, STT_SERVER_PORT,
} from './config.js';

const execFileAsync = promisify(execFile);

// === Wake-word detection ===

const WAKE_RE = /\b(дж|ж|ч|д)?[аео]?р[вб][иеыэ][сзцш]\b/i;
const JUNK_LEAD = new Set(['с', 'а', 'и', 'но', 'же', 'ну', 'э', 'эй', 'о', 'вис', 'виз']);

export function hasWake(text) {
  const low = text.toLowerCase();
  return WAKE_WORDS.some(w => low.includes(w)) || WAKE_RE.test(low);
}

export function stripWakeWord(text) {
  let low = text.toLowerCase();
  for (const w of WAKE_WORDS) {
    low = low.replaceAll(w, ' ');
  }
  low = low.replace(WAKE_RE, ' ');
  low = low.trim().replace(/[,.\-—:!?]+/g, ' ').trim();
  const words = low.split(/\s+/);
  while (words.length && (words[0].length <= 1 || JUNK_LEAD.has(words[0]))) {
    words.shift();
  }
  return words.join(' ').trim();
}

// === SoX microphone capture ===

export function listenUtterance(maxSeconds = MAX_UTTERANCE_SEC, silenceSec = SILENCE_SEC) {
  return new Promise((resolve) => {
    const tmpPath = join(tmpdir(), `jarvis_mic_${Date.now()}.wav`);
    const silenceMs = Math.round(silenceSec * 1000);
    const maxMs = maxSeconds * 1000;

    // SoX rec command with VAD:
    // - silence 1 0.1 0.1% → wait for speech start
    // - silence 1 {silenceSec} 0.1% → stop after silence
    const args = [
      '-q', '-r', String(FS), '-c', '1', '-b', '16', '-e', 'signed-integer',
      tmpPath,
      'silence', '1', '0.1', '0.1%',
      '1', String(silenceSec), '0.1%',
    ];

    const proc = spawn('rec', args, { stdio: 'ignore' });
    const timer = setTimeout(() => {
      proc.kill('SIGTERM');
    }, maxMs);

    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (existsSync(tmpPath)) {
        const stat = statSync(tmpPath);
        if (stat.size < 4000) {
          unlinkSync(tmpPath);
          resolve(null);
        } else {
          resolve(tmpPath);
        }
      } else {
        resolve(null);
      }
    });

    proc.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

// === STT via sidecar server ===

export async function transcribe(wavPath, modelSize = WHISPER_MODEL) {
  if (!wavPath || !existsSync(wavPath)) return '';

  // Try sidecar server first
  try {
    const formData = new FormData();
    const buffer = readFileSync(wavPath);
    const blob = new Blob([buffer], { type: 'audio/wav' });
    formData.append('audio', blob, 'audio.wav');
    formData.append('model', modelSize);
    formData.append('language', WHISPER_LANG);
    formData.append('prompt', STT_HINT);
    formData.append('beam_size', String(WHISPER_BEAM_SIZE));

    const res = await fetch(`http://localhost:${STT_SERVER_PORT}/transcribe`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(30000),
    });

    if (res.ok) {
      const data = await res.json();
      return (data.text || '').trim();
    }
  } catch (err) {
    if (DEBUG) console.debug('[audio] STT server not available:', err.message);
  }

  // Fallback: run Whisper directly via Python
  try {
    const { stdout } = await execFileAsync('python3', [
      '-c',
      `
import sys, json
from faster_whisper import WhisperModel
model = WhisperModel("${modelSize}", device="cpu", compute_type="int8", cpu_threads=8)
segments, _ = model.transcribe("${wavPath}", language="${WHISPER_LANG}", temperature=0.0, initial_prompt="${STT_HINT}", beam_size=${WHISPER_BEAM_SIZE}, condition_on_previous_text=False)
print("".join(s.text for s in segments).strip())
`,
    ], { timeout: 30000 });
    return stdout.trim();
  } catch (err) {
    console.error('[audio] transcribe error:', err.message);
    return '';
  }
}

export function cleanup(path) {
  try {
    if (path && existsSync(path)) unlinkSync(path);
  } catch {}
}

// === Listen + Transcribe ===

export async function listenAndTranscribe(opts = {}) {
  const maxSeconds = opts.maxSeconds ?? MAX_UTTERANCE_SEC;
  const silenceSec = opts.silenceSec ?? SILENCE_SEC;
  const wakeFilter = opts.wakeFilter ?? false;
  const analyzeEmotion = opts.analyzeEmotion ?? false;

  const audio = await listenUtterance(maxSeconds, silenceSec);
  if (!audio) return { text: '', audio: null };

  if (wakeFilter && WAKE_FAST_MODEL) {
    const fast = await transcribe(audio, WAKE_FAST_MODEL);
    if (fast && DEBUG) console.debug('[audio] fast layer:', fast);
    if (!hasWake(fast)) return { text: '', audio };
  }

  const text = await transcribe(audio);
  if (text && DEBUG) console.debug('[audio] heard:', text);

  return { text, audio };
}
