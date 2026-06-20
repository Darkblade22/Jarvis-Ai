import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { escapeAppleScript } from './sanitize.js';

const execFileAsync = promisify(execFile);

export function osa(script, timeout = 10) {
  return execFileAsync('osascript', ['-e', script], { timeout: timeout * 1000, maxBuffer: 1024 * 1024 })
    .then(({ stdout }) => stdout.trim())
    .catch((err) => {
      console.error('[osa] error:', err.stderr?.trim() || err.message);
      return '';
    });
}

export function osaMulti(script, timeout = 15) {
  return execFileAsync('osascript', ['-'], {
    input: script,
    timeout: timeout * 1000,
    maxBuffer: 1024 * 1024,
  })
    .then(({ stdout }) => stdout.trim())
    .catch((err) => {
      console.error('[osa-multi] error:', err.stderr?.trim() || err.message);
      return '';
    });
}

export function notify(title, message) {
  const safeTitle = escapeAppleScript(title);
  const safeMsg = escapeAppleScript(message);
  return osa(`display notification "${safeMsg}" with title "${safeTitle}"`);
}

export function shell(cmd, timeout = 30) {
  return execFileAsync('bash', ['-c', cmd], { timeout: timeout * 1000, maxBuffer: 1024 * 1024 })
    .then(({ stdout, stderr }) => (stdout || stderr).trim())
    .catch((err) => {
      if (err.stdout) return err.stdout.trim();
      console.error('[shell] error:', err.message);
      return '';
    });
}

export function shellRaw(cmd, timeout = 30) {
  return execFileAsync('bash', ['-c', cmd], { timeout: timeout * 1000, maxBuffer: 1024 * 1024 })
    .then(({ stdout }) => stdout.trim())
    .catch((err) => {
      throw err;
    });
}
