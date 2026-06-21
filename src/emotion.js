import { readFileSync } from 'node:fs';
import * as settings from './settings.js';

let _lastEmotion = 'нейтральное';

export async function analyzeAudio(audioPath, sttPort = 9100) {
  try {
    const buffer = readFileSync(audioPath);
    const formData = new FormData();
    const blob = new Blob([buffer], { type: 'audio/wav' });
    formData.append('audio', blob, 'audio.wav');

    const res = await fetch(`http://localhost:${sttPort}/analyze_emotion`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(5000),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.emotion) _lastEmotion = data.emotion;
      return data;
    }
  } catch {}

  return { emotion: 'нейтральное', energy: 0, tempo: 0, silence: 0 };
}

export function getLastEmotion() {
  return _lastEmotion;
}

export function getEmotionContext() {
  switch (_lastEmotion) {
    case 'усталость':
      return 'Пользователь звучит уставшим — будь короче и предложи отдых.';
    case 'раздражение':
      return 'Пользователь звучит раздражённо — будь предельно кратким и спокойным.';
    case 'стресс':
      return 'Пользователь в стрессе — предложи перерыв, будь supportive.';
    case 'хорошее настроение':
      return 'Пользователь в хорошем настроении — можно быть чуть ироничнее.';
    default:
      return '';
  }
}

export function isEnabled() {
  return settings.get('emotion');
}
