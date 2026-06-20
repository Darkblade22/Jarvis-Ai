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
