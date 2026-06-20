"""Общие утилиты для взаимодействия с macOS через AppleScript.

Централизует _osa / _osa_multi, чтобы избежать дублирования в
commands.py, browser_agent.py, calendar_mail.py.
"""
import logging
import subprocess

log = logging.getLogger("jarvis.macos_utils")


def osa(script, timeout=10):
    """Выполнить однострочный AppleScript, вернуть stdout."""
    try:
        r = subprocess.run(["osascript", "-e", script],
                           capture_output=True, text=True, timeout=timeout)
        return r.stdout.strip()
    except Exception as e:
        log.debug("AppleScript ошибка: %s", e)
        return ""


def osa_multi(script, timeout=15):
    """Выполнить многострочный AppleScript (через stdin)."""
    try:
        r = subprocess.run(["osascript", "-"],
                           input=script, capture_output=True, text=True, timeout=timeout)
        return r.stdout.strip()
    except Exception as e:
        log.debug("AppleScript ошибка: %s", e)
        return ""


def notify(title, message):
    """Показать macOS-уведомление (NotificationCenter).

    Используется для напоминаний, которые пользователь может пропустить
    если он в наушниках или далеко от колонок.
    """
    # Экранируем кавычки для AppleScript
    safe_title = title.replace('"', '\\"')
    safe_msg = message.replace('"', '\\"')
    script = (
        f'display notification "{safe_msg}" with title "{safe_title}"'
    )
    osa(script)
    log.debug("Уведомление: %s — %s", title, message)
