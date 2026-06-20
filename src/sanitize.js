import { homedir } from 'node:os';
import { resolve, sep } from 'node:path';

const HOME = homedir();

// Чувствительные пути внутри $HOME — запрещены для чтения/записи через инструменты.
const BLOCKED_SUBPATHS = [
  '/.ssh', '/.aws', '/.gnupg', '/.config', '/.npmrc', '/.netrc', '/.docker',
  '/.zshrc', '/.bashrc', '/.zprofile', '/.bash_profile', '/.profile', '/.gitconfig',
  '/library/keychains', '/library/launchagents', '/library/launchdaemons',
  '/library/cookies', '/library/application support/google',
];

// Безопасное разрешение пути для файловых инструментов.
// Разрешает только пути внутри $HOME и вне чувствительных каталогов.
// Возвращает абсолютный путь или null (доступ запрещён).
export function safeResolvePath(p) {
  if (!p || typeof p !== 'string') return null;
  const expanded = p.startsWith('~') ? HOME + p.slice(1) : p;
  let abs;
  try { abs = resolve(expanded); } catch { return null; }
  if (abs !== HOME && !abs.startsWith(HOME + sep)) return null;
  const rel = abs.slice(HOME.length).toLowerCase();
  if (BLOCKED_SUBPATHS.some(b => rel === b || rel.startsWith(b + '/'))) return null;
  return abs;
}

export function escapeShell(arg) {
  if (arg == null) return "''";
  return "'" + String(arg).replace(/'/g, "'\\''") + "'";
}

export function escapeAppleScript(str) {
  if (str == null) return '';
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}

export function escapeJsString(str) {
  if (str == null) return '';
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/`/g, '\\`')
    .replace(/\$/g, '\\$');
}

export function escapeJsTemplate(str) {
  return escapeJsString(str);
}

export function sanitizePath(path) {
  if (!path || typeof path !== 'string') return '.';
  const cleaned = path.replace(/[`$\\;|&><\n\r]/g, '');
  if (cleaned.includes('..') && !cleaned.startsWith('/') && !cleaned.startsWith('~')) {
    return '.';
  }
  return cleaned || '.';
}

export function sanitizeSelector(selector) {
  if (!selector || typeof selector !== 'string') return '';
  return selector.replace(/['";\\]/g, '');
}

export function validateInt(val, min = -Infinity, max = Infinity, fallback = 0) {
  const n = parseInt(val, 10);
  if (isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function validatePathArg(path) {
  if (!path || typeof path !== 'string') return '.';
  if (path.includes('&&') || path.includes('||') || path.includes(';') ||
      path.includes('|') || path.includes('`') || path.includes('$(')) {
    return '.';
  }
  return path;
}
