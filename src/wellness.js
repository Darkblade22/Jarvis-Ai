import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { osa, notify } from './osa.js';
import { now, isEvening } from './geo.js';
import {
  IDLE_CHECK_SEC, IDLE_REMINDER_MIN, WORK_REMINDER_MIN,
  WORK_REMINDER_REPEAT_MIN, SLEEP_REMINDER_HOUR,
} from './config.js';

const execFileAsync = promisify(execFile);

let _interval = null;
let _workStart = Date.now();
let _lastReminder = 0;
let _lastSleepReminderDay = '';

async function getIdleSec() {
  try {
    const { stdout } = await execFileAsync('ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { timeout: 5000 });
    for (const line of stdout.split('\n')) {
      if (line.includes('HIDIdleTime')) {
        const val = line.split('=')[1]?.trim().replace(/"/g, '');
        const idleNs = parseInt(val);
        if (!isNaN(idleNs)) return idleNs / 1e9;
      }
    }
  } catch {}
  return 0;
}

async function checkAndRemind(speakFn) {
  const nowMs = Date.now();
  const idleSec = await getIdleSec();
  const idleMin = idleSec / 60;

  if (idleMin >= IDLE_REMINDER_MIN) {
    if (nowMs - _lastReminder > WORK_REMINDER_REPEAT_MIN * 60000) {
      const msg = 'Сэр, вы давно не двигались. Рекомендую немного размяться.';
      if (speakFn) await speakFn(msg);
      await notify('JARVIS', 'Рекомендую немного размяться');
      _lastReminder = nowMs;
      _workStart = nowMs;
      return;
    }
  }

  const workMin = (nowMs - _workStart) / 60000;
  if (workMin >= WORK_REMINDER_MIN && idleMin < 5) {
    if (nowMs - _lastReminder > WORK_REMINDER_REPEAT_MIN * 60000) {
      const msg = 'Сэр, вы уже долго работаете. Возможно, стоит немного отдохнуть.';
      if (speakFn) await speakFn(msg);
      await notify('JARVIS', 'Возможно, стоит немного отдохнуть');
      _lastReminder = nowMs;
      _workStart = nowMs;
      return;
    }
  }

  if (idleMin > 10) {
    _workStart = nowMs;
  }

  const d = now();
  const today = d.toISOString().slice(0, 10);
  if (d.getHours() >= SLEEP_REMINDER_HOUR && today !== _lastSleepReminderDay) {
    const msg = 'Сэр, уже поздно. Не забудьте о режиме сна.';
    if (speakFn) await speakFn(msg);
    await notify('JARVIS', 'Не забудьте о режиме сна');
    _lastSleepReminderDay = today;
  }
}

export function start(speakFn) {
  if (_interval) return;
  _workStart = Date.now();
  _interval = setInterval(() => {
    checkAndRemind(speakFn).catch(() => {});
  }, IDLE_CHECK_SEC * 1000);
  _interval.unref?.();
  console.log(`[wellness] Started (work=${WORK_REMINDER_MIN}min, idle=${IDLE_REMINDER_MIN}min)`);
}

export function stop() {
  if (_interval) {
    clearInterval(_interval);
    _interval = null;
  }
}
