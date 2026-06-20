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

log = logging.getLogger("jarvis.calendar_mail")


def _osa(script, timeout=10):
    """Выполнить AppleScript, вернуть stdout."""
    try:
        r = subprocess.run(["osascript", "-e", script],
                           capture_output=True, text=True, timeout=timeout)
        return r.stdout.strip()
    except Exception as e:
        log.debug("AppleScript ошибка: %s", e)
        return ""


def _osa_multi(script, timeout=15):
    """Выполнить многострочный AppleScript."""
    try:
        r = subprocess.run(["osascript", "-"],
                           input=script, capture_output=True, text=True, timeout=timeout)
        return r.stdout.strip()
    except Exception as e:
        log.debug("AppleScript ошибка: %s", e)
        return ""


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
