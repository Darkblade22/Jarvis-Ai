"""Умные напоминания: мониторинг активности пользователя.

Отслеживает:
- длительную работу без перерыва (>90 мин) -> «отдохните, сэр»
- бездействие (>60 мин) -> «разомнитесь, сэр»
- позднее время (>23:00) -> «пора спать, сэр»

Ненавязчивые: каждое напоминание звучит не чаще, чем раз в WORK_REMINDER_REPEAT_MIN.
"""
import logging
import subprocess
import threading
import time

from .config import (
    IDLE_CHECK_SEC, IDLE_REMINDER_MIN,
    SLEEP_REMINDER_HOUR, WORK_REMINDER_MIN, WORK_REMINDER_REPEAT_MIN,
)
from .geo import is_evening, now
from .macos_utils import notify as _notify
from .tts import speak

log = logging.getLogger("jarvis.wellness")

_running = False
_thread = None

# Время начала непрерывной работы (обновляется при активности).
_work_start = time.time()
_last_reminder = 0  # время последнего напоминания
_last_sleep_reminder_day = ""  # чтобы не повторять сон каждый час


def _get_idle_sec():
    """Получить время бездействия системы (сек) через ioreg."""
    try:
        out = subprocess.run(
            ["ioreg", "-c", "IOHIDSystem", "-d", "4"],
            capture_output=True, text=True, timeout=5,
        ).stdout
        for line in out.split("\n"):
            if "HIDIdleTime" in line:
                val = line.split("=")[-1].strip().strip('"')
                idle_ns = int(val)
                return idle_ns / 1e9  # наносекунды -> секунды
    except Exception:
        pass
    return 0


def _get_active_app():
    """Имя активного приложения (чтобы понять, работает ли пользователь)."""
    try:
        script = 'tell application "System Events" to get name of first process whose frontmost is true'
        out = subprocess.run(["osascript", "-e", script],
                             capture_output=True, text=True, timeout=3).stdout.strip()
        return out
    except Exception:
        return ""


def _check_and_remind():
    """Проверить активность и озвучить напоминание при необходимости."""
    global _work_start, _last_reminder, _last_sleep_reminder_day

    now_t = time.time()
    idle_sec = _get_idle_sec()
    idle_min = idle_sec / 60

    # Бездействие > 60 мин -> размяться
    if idle_min >= IDLE_REMINDER_MIN:
        if now_t - _last_reminder > WORK_REMINDER_REPEAT_MIN * 60:
            msg = "Сэр, вы давно не двигались. Рекомендую немного размяться."
            speak(msg)
            _notify("JARVIS", "Рекомендую немного размяться")
            _last_reminder = now_t
            _work_start = now_t
            return

    # Активная работа > 90 мин без перерыва -> отдохнуть
    work_min = (now_t - _work_start) / 60
    if work_min >= WORK_REMINDER_MIN and idle_min < 5:
        if now_t - _last_reminder > WORK_REMINDER_REPEAT_MIN * 60:
            msg = "Сэр, вы уже долго работаете. Возможно, стоит немного отдохнуть."
            speak(msg)
            _notify("JARVIS", "Возможно, стоит немного отдохнуть")
            _last_reminder = now_t
            _work_start = now_t
            return

    # Если был перерыв > 10 мин — сбрасываем счётчик работы
    if idle_min > 10:
        _work_start = now_t

    # Вечернее/ночное напоминание о сне
    current = now()
    today = current.strftime("%Y-%m-%d")
    if current.hour >= SLEEP_REMINDER_HOUR and today != _last_sleep_reminder_day:
        msg = "Сэр, уже поздно. Не забудьте о режиме сна."
        speak(msg)
        _notify("JARVIS", "Не забудьте о режиме сна")
        _last_sleep_reminder = today
        _last_sleep_reminder_day = today


def _loop():
    """Фоновый цикл проверки активности."""
    global _work_start
    _work_start = time.time()
    while _running:
        try:
            _check_and_remind()
        except Exception as e:
            log.debug("Ошибка wellness-проверки: %s", e)
        time.sleep(IDLE_CHECK_SEC)


def start():
    """Запустить фоновый мониторинг активности."""
    global _running, _thread
    if _running:
        return
    _running = True
    _thread = threading.Thread(target=_loop, daemon=True)
    _thread.start()
    log.info("Wellness-мониторинг запущен (работа=%dмин, бездействие=%dмин)",
             WORK_REMINDER_MIN, IDLE_REMINDER_MIN)


def stop():
    """Остановить мониторинг."""
    global _running
    _running = False
