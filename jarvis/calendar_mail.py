"""Интеграция с macOS Calendar и Mail через AppleScript.

Calendar:
- список событий на сегодня / завтра / неделю
- следующие события

Mail:
- непрочитанные письма
- последние письма от конкретного отправителя

Не требует внешних зависимостей — использует встроенный AppleScript.
"""
import logging
import subprocess

from .geo import now as geo_now
from .macos_utils import osa as _osa, osa_multi as _osa_multi

log = logging.getLogger("jarvis.calendar_mail")


# --- Calendar ---

def get_today_events():
    """События календаря на сегодня."""
    today = geo_now()
    date_str = today.strftime("%d/%m/%Y")
    script = f'''
    set output to ""
    tell application "Calendar"
        repeat with c in calendars
            set dayStart to (current date) - (time of (current date))
            set dayEnd to dayStart + (24 * 60 * 60)
            set theEvents to (every event of c whose start date is greater than dayStart and start date is less than dayEnd)
            repeat with e in theEvents
                set eStart to start date of e
                set eEnd to end date of e
                set eSummary to summary of e
                set h to (time of eStart) div 3600 as string
                set m to ((time of eStart) mod 3600) div 60 as string
                set output to output & h & ":" & m & " — " & eSummary & "\\n"
            end repeat
        end repeat
    end tell
    return output
    '''
    result = _osa_multi(script)
    if not result:
        return "На сегодня нет событий в календаре, сэр."
    lines = [l.strip() for l in result.split("\n") if l.strip()]
    if not lines:
        return "На сегодня нет событий в календаре, сэр."
    return "Расписание на сегодня, сэр: " + ". ".join(lines[:10]) + "."


def get_upcoming_events(count=3):
    """Следующие N событий (ближайшие)."""
    script = f'''
    set output to ""
    tell application "Calendar"
        set now to (current date)
        set allEvents to {{}}
        repeat with c in calendars
            set theEvents to (every event of c whose start date is greater than now)
            repeat with e in theEvents
                set allEvents to allEvents & {{start date of e, summary of e}}
            end repeat
        end repeat
        -- Сортировка не поддерживается в AppleScript, просто первые N
        set maxCount to {count}
        set cnt to 0
        repeat with i from 1 to (count of allEvents) by 2
            if cnt >= maxCount then exit repeat
            set eDate to item i of allEvents
            set eSummary to item (i + 1) of allEvents
            set h to (time of eDate) div 3600 as string
            set m to ((time of eDate) mod 3600) div 60 as string
            set d to (day of eDate) as string
            set output to output & d & " " & h & ":" & m & " — " & eSummary & "\\n"
            set cnt to cnt + 1
        end repeat
    end tell
    return output
    '''
    result = _osa_multi(script)
    if not result:
        return "Нет ближайших событий, сэр."
    lines = [l.strip() for l in result.split("\n") if l.strip()]
    if not lines:
        return "Нет ближайших событий, сэр."
    return "Ближайшие события, сэр: " + ". ".join(lines) + "."


# --- Mail ---

def get_unread_mail_count():
    """Количество непрочитанных писем."""
    script = '''
    tell application "Mail"
        return count of (messages whose read status is false) of inbox
    end tell
    '''
    result = _osa(script)
    try:
        count = int(result)
        if count == 0:
            return "Непрочитанных писем нет, сэр."
        return f"У вас {count} непрочитанных писем, сэр."
    except (ValueError, TypeError):
        return "Не удалось проверить почту, сэр."


def get_recent_mail(count=5):
    """Последние N писем из inbox."""
    script = f'''
    set output to ""
    tell application "Mail"
        set theMessages to (messages of inbox)
        set maxCount to {count}
        set cnt to 0
        repeat with i from 1 to (count of theMessages)
            if cnt >= maxCount then exit repeat
            set m to item i of theMessages
            set mSubject to subject of m
            set mSender to sender of m
            set mRead to read status of m
            set mark to "●" -- unread
            if mRead is true then set mark to "○" -- read
            set output to output & mark & " " & mSender & " — " & mSubject & "\\n"
            set cnt to cnt + 1
        end repeat
    end tell
    return output
    '''
    result = _osa_multi(script)
    if not result:
        return "Не удалось получить письма, сэр."
    lines = [l.strip() for l in result.split("\n") if l.strip()]
    if not lines:
        return "Почтовый ящик пуст, сэр."
    unread = sum(1 for l in lines if l.startswith("●"))
    summary = f"Последние письма, сэр ({unread} непрочитанных): " + ". ".join(lines) + "."
    return summary


def get_mail_from_sender(sender_name):
    """Письма от конкретного отправителя (последние 3)."""
    script = f'''
    set output to ""
    tell application "Mail"
        set theMessages to (messages of inbox whose sender contains "{sender_name}")
        set cnt to 0
        repeat with m in theMessages
            if cnt >= 3 then exit repeat
            set mSubject to subject of m
            set mDate to date received of m
            set output to output & mSubject & " (" & (mDate as string) & ")\\n"
            set cnt to cnt + 1
        end repeat
    end tell
    return output
    '''
    result = _osa_multi(script)
    if not result:
        return f"Писем от {sender_name} не найдено, сэр."
    lines = [l.strip() for l in result.split("\n") if l.strip()]
    return f"Письма от {sender_name}: " + ". ".join(lines) + "."


# --- Создание событий календаря ---

def create_event(title, date_str, time_str, duration_min=60, calendar_name=None):
    """Создать событие в календаре.

    Параметры:
    - title: название события
    - date_str: дата в формате DD.MM.YYYY
    - time_str: время в формате HH:MM
    - duration_min: длительность в минутах (по умолчанию 60)
    - calendar_name: имя календаря (по умолчанию первый доступный)
    """
    # Парсим дату и время
    try:
        day, month, year = date_str.split(".")
        hour, minute = time_str.split(":")
    except (ValueError, TypeError):
        return "Не понял формат даты или времени, сэр. Используйте: «завтра в 15:00»."

    # Определяем календарь
    if not calendar_name:
        calendar_name = _osa('tell application "Calendar" to get name of first calendar')
        if not calendar_name:
            return "Не нашёл календарь, сэр."

    # Экранируем кавычки в названии
    safe_title = title.replace('"', '\\"')

    script = f'''
    tell application "Calendar"
        tell calendar "{calendar_name}"
            set eventDate to (current date)
            set day of eventDate to {int(day)}
            set month of eventDate to {int(month)}
            set year of eventDate to {int(year)}
            set hours of eventDate to {int(hour)}
            set minutes of eventDate to {int(minute)}
            set seconds of eventDate to 0
            set newEvent to make new event with properties {{summary:"{safe_title}", start date:eventDate, end date:(eventDate + ({duration_min} * 60))}}
            show newEvent
        end tell
    end tell
    '''
    result = _osa_multi(script, timeout=10)
    log.info("Создано событие: %s на %s в %s", title, date_str, time_str)
    return f"Событие «{title}» добавлено в календарь на {date_str} в {time_str}, сэр."


def parse_relative_date(text):
    """Парсить относительные даты из текста: «сегодня», «завтра», «послезавтра».

    Возвращает (date_str, time_str) или (None, None).
    """
    from .geo import now as geo_now
    import re

    now = geo_now()
    date = None

    if "сегодня" in text:
        date = now
    elif "послезавтра" in text:
        from datetime import timedelta
        date = now + timedelta(days=2)
    elif "завтра" in text:
        from datetime import timedelta
        date = now + timedelta(days=1)

    # Время
    m = re.search(r"(\d{1,2})[: часов]+(\d{0,2})", text)
    if not m:
        # «в 15»
        m = re.search(r"в\s+(\d{1,2})(?!\d)", text)
        if m:
            time_str = f"{int(m.group(1)):02d}:00"
        else:
            time_str = None
    else:
        hour = int(m.group(1))
        minute = int(m.group(2)) if m.group(2) else 0
        time_str = f"{hour:02d}:{minute:02d}"

    if date and time_str:
        return date.strftime("%d.%m.%Y"), time_str
    if date and not time_str:
        return date.strftime("%d.%m.%Y"), "10:00"  # дефолт
    return None, None
