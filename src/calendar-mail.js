import { osa, osaMulti } from './osa.js';
import { now } from './geo.js';
import { escapeAppleScript, validateInt } from './sanitize.js';

export async function getTodayEvents() {
  const script = `
    set today to (current date)
    set time of today to 0
    set tomorrow to today + (1 * days)
    set output to ""
    tell application "Calendar"
      repeat with c in calendars
        set evs to (every event of c whose start date is greater than or equal to today and start date is less than tomorrow)
        repeat with e in evs
          set eTime to time string of (start date of e)
          set eName to summary of e
          set output to output & eTime & " — " & eName & linefeed
        end repeat
      end repeat
    end tell
    return output
  `;
  const result = await osaMulti(script);
  if (!result) return 'На сегодня нет событий, сэр.';
  const lines = result.split('\n').filter(l => l.trim());
  if (!lines.length) return 'На сегодня нет событий, сэр.';
  return 'Расписание на сегодня, сэр: ' + lines.join('. ') + '.';
}

export async function getUpcomingEvents(count = 3) {
  const script = `
    set now to (current date)
    set output to ""
    tell application "Calendar"
      repeat with c in calendars
        set evs to (every event of c whose start date is greater than now)
        repeat with i from 1 to ${count}
          try
            set e to item i of evs
            set eTime to time string of (start date of e)
            set eDate to date string of (start date of e)
            set eName to summary of e
            set output to output & eDate & " " & eTime & " — " & eName & linefeed
          end try
        end repeat
      end repeat
    end tell
    return output
  `;
  const result = await osaMulti(script);
  if (!result) return 'Нет ближайших событий, сэр.';
  const lines = result.split('\n').filter(l => l.trim());
  if (!lines.length) return 'Нет ближайших событий, сэр.';
  return 'Ближайшие события, сэр: ' + lines.join('. ') + '.';
}

export async function getUnreadMailCount() {
  const result = await osa('tell application "Mail" to count of (messages whose read status is false) of inbox');
  if (!result) return 'Не удалось проверить почту, сэр.';
  return `У вас ${result} непрочитанных писем, сэр.`;
}

export async function getRecentMail(count = 5) {
  const script = `
    set output to ""
    tell application "Mail"
      set msgs to (messages of inbox)
      set unread to 0
      repeat with i from 1 to ${count}
        try
          set m to item i of msgs
          set sender to sender of m
          set subj to subject of m
          set isRead to read status of m
          if not isRead then set unread to unread + 1
          set mark to "○"
          if isRead then set mark to "●"
          set output to output & mark & " " & subj & " от " & sender & linefeed
        end try
      end repeat
      set output to output & "Непрочитанных: " & unread
    end tell
    return output
  `;
  const result = await osaMulti(script);
  if (!result) return 'Не удалось получить почту, сэр.';
  return `Почта, сэр: ${result.replace(/\n/g, '. ')}.`;
}

export async function createEvent(title, dateStr, timeStr, durationMin = 60, calendarName = null) {
  const [dd, mm, yyyy] = dateStr.split('.');
  if (!dd || !mm || !yyyy) return 'Неверный формат даты, сэр. Используйте ДД.ММ.ГГГГ.';
  const [hh, min] = timeStr.split(':');
  if (hh === undefined) return 'Неверный формат времени, сэр. Используйте ЧЧ:ММ.';

  const yi = validateInt(yyyy, 2000, 2100, new Date().getFullYear());
  const mi = validateInt(mm, 1, 12, 1);
  const di = validateInt(dd, 1, 31, 1);
  const hi = validateInt(hh, 0, 23, 10);
  const mini = validateInt(min, 0, 59, 0);
  const dur = validateInt(durationMin, 1, 1440, 60);

  let calName = calendarName;
  if (!calName) {
    calName = await osa('tell application "Calendar" to name of first calendar');
    if (!calName) return 'Не найден календарь, сэр.';
  }

  const safeCal = escapeAppleScript(calName);
  const safeTitle = escapeAppleScript(title);
  const script = `
    tell application "Calendar"
      tell calendar "${safeCal}"
        set startDate to (current date)
        set year of startDate to ${yi}
        set month of startDate to ${mi}
        set day of startDate to ${di}
        set hours of startDate to ${hi}
        set minutes of startDate to ${mini}
        set seconds of startDate to 0
        set endDate to startDate + (${dur} * minutes)
        make new event with properties {summary:"${safeTitle}", start date:startDate, end date:endDate}
      end tell
    end tell
  `;
  await osaMulti(script);
  return `Событие «${title}» создано на ${dateStr} в ${timeStr}, сэр.`;
}

export function parseRelativeDate(text) {
  const d = now();
  let dateStr = null;
  const lower = text.toLowerCase();

  if (lower.includes('сегодня')) {
    dateStr = formatDate(d);
  } else if (lower.includes('завтра')) {
    const t = new Date(d);
    t.setDate(t.getDate() + 1);
    dateStr = formatDate(t);
  } else if (lower.includes('послезавтра')) {
    const t = new Date(d);
    t.setDate(t.getDate() + 2);
    dateStr = formatDate(t);
  }

  if (!dateStr) return [null, null];

  let timeStr = '10:00';
  const timeMatch = text.match(/(\d{1,2})[:\s]*(\d{0,2})\s*(?:час|минут)?/);
  if (timeMatch) {
    const h = timeMatch[1].padStart(2, '0');
    const m = (timeMatch[2] || '00').padStart(2, '0');
    timeStr = `${h}:${m}`;
  }

  return [dateStr, timeStr];
}

function formatDate(d) {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}
