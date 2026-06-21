import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { MEMORY_DIR, LLM_MODEL, EMOTION_ANALYZE, USE_TOOL_CALLING,
  DEFAULT_CITY, BRIEFING_MORNING_HOUR, BRIEFING_EVENING_HOUR } from './config.js';
import { writeJsonAtomic } from './fsutil.js';

const SETTINGS_FILE = join(MEMORY_DIR, 'settings.json');

// Рантайм-настройки: дефолты из конфига, переопределяются пользователем через UI
// и переживают перезапуск. Модули читают значения через get().
const _defaults = {
  llm_model: LLM_MODEL,
  emotion: EMOTION_ANALYZE,
  tool_calling: USE_TOOL_CALLING,
  city: DEFAULT_CITY,
  morning_hour: BRIEFING_MORNING_HOUR,
  evening_hour: BRIEFING_EVENING_HOUR,
};

let _settings = { ..._defaults };

export function load() {
  try {
    if (existsSync(SETTINGS_FILE)) {
      const data = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
      _settings = { ..._defaults, ...data };
    }
  } catch { /* первый запуск */ }
  return _settings;
}

export function getAll() {
  return { ..._settings };
}

export function get(key) {
  return _settings[key];
}

// Обновление с валидацией. Возвращает применённые значения.
export function update(patch = {}) {
  if (typeof patch.llm_model === 'string' && patch.llm_model) _settings.llm_model = patch.llm_model;
  if (typeof patch.emotion === 'boolean') _settings.emotion = patch.emotion;
  if (typeof patch.tool_calling === 'boolean') _settings.tool_calling = patch.tool_calling;
  if (typeof patch.city === 'string' && patch.city.trim()) _settings.city = patch.city.trim();
  const mh = parseInt(patch.morning_hour, 10);
  if (!isNaN(mh) && mh >= 0 && mh <= 23) _settings.morning_hour = mh;
  const eh = parseInt(patch.evening_hour, 10);
  if (!isNaN(eh) && eh >= 0 && eh <= 23) _settings.evening_hour = eh;
  try { writeJsonAtomic(SETTINGS_FILE, _settings); } catch { /* noop */ }
  return getAll();
}

load();
