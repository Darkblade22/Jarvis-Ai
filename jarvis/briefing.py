"""Утренний брифинг и вечерний аудит.

Утренний брифинг (BRIEFING_MORNING_HOUR):
- текущая дата
- погода
- новости
- список задач
- цели на день
- напутствие

Вечерний аудит (BRIEFING_EVENING_HOUR):
- сколько времени работал
- над какими задачами
- что выполнено
- что осталось
- рекомендации

Трекинг работы: фиксирует активное приложение каждую минуту, считает
время по категориям (код, дизайн, браузер, общение…).
"""
import json
import logging
import os
import threading
import time
from datetime import datetime

from .config import (
    BRIEFING_EVENING_HOUR, BRIEFING_FILE, BRIEFING_MORNING_HOUR,
    WORK_TRACKING_FILE,
)
from . import screen
from .geo import now as geo_now, now_str
from .memory_store import get_goals, get_tasks
from .news import get_news
from .tts import speak
from .weather_helper import weather as get_weather

log = logging.getLogger("jarvis.briefing")

_MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня",
           "июля", "августа", "сентября", "октября", "ноября", "декабря"]

# --- Трекинг времени работы ---

_work_log = {}  # {"код": 120, "браузер": 45, ...} в минутах
_tracking = False
_track_thread = None


def _load_work_log():
    """Загрузить лог работы с диска."""
    global _work_log
    try:
        with open(WORK_TRACKING_FILE, "r", encoding="utf-8") as f:
            _work_log = json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        _work_log = {}


def _save_work_log():
    """Сохранить лог работы на диск."""
    try:
        with open(WORK_TRACKING_FILE, "w", encoding="utf-8") as f:
            json.dump(_work_log, f, ensure_ascii=False)
    except Exception as e:
        log.debug("Не удалось сохранить лог работы: %s", e)


def _track_loop():
    """Фоновый цикл трекинга: каждую минуту фиксирует категорию работы."""
    global _tracking
    _load_work_log()
    today = geo_now().strftime("%Y-%m-%d")
    if today not in _work_log:
        _work_log[today] = {}
    while _tracking:
        ctx = screen.get_context()
        category = ctx.get("category", "другое")
        if not category:
            category = "другое"
        today = geo_now().strftime("%Y-%m-%d")
        if today not in _work_log:
            _work_log[today] = {}
        _work_log[today][category] = _work_log[today].get(category, 0) + 1
        _save_work_log()
        time.sleep(60)  # фиксируем каждую минуту


def start_tracking():
    """Запустить трекинг времени работы."""
    global _tracking, _track_thread
    if _tracking:
        return
    _tracking = True
    _track_thread = threading.Thread(target=_track_loop, daemon=True)
    _track_thread.start()
    log.info("Трекинг работы запущен")


def stop_tracking():
    """Остановить трекинг."""
    global _tracking
    _tracking = False


# --- Утренний брифинг ---

def _load_briefing_state():
    """Загрузить состояние брифингов (какие уже показаны сегодня)."""
    try:
        with open(BRIEFING_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def _save_briefing_state(state):
    try:
        with open(BRIEFING_FILE, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False)
    except Exception:
        pass


def morning_briefing():
    """Сформировать и озвучить утренний брифинг."""
    now = geo_now()
    today = now.strftime("%Y-%m-%d")
    state = _load_briefing_state()
    if state.get("morning") == today:
        return  # уже показан сегодня

    parts = []
    # Приветствие + дата
    greeting = "Доброе утро, сэр."
    date_str = f"Сегодня {now.day} {_MONTHS[now.month - 1]}."
    parts.append(f"{greeting} {date_str}")

    # Погода
    weather = get_weather()
    if "Не удалось" not in weather:
        parts.append(weather)

    # Новости
    news = get_news(force=True)
    if "Не удалось" not in news:
        parts.append(news)

    # Задачи
    tasks = get_tasks(status="open")
    if tasks:
        task_list = ", ".join(t["text"] for t in tasks[:5])
        parts.append(f"У вас {len(tasks)} открытых задач: {task_list}")

    # Цели
    goals = get_goals(status="active")
    if goals:
        goal_list = "; ".join(g["text"] for g in goals[:3])
        parts.append(f"Цели на сегодня: {goal_list}")

    # Календарь
    try:
        from . import calendar_mail
        events = calendar_mail.get_today_events()
        if "нет событий" not in events:
            parts.append(events)
    except Exception:
        pass

    # Почта
    try:
        mail_info = calendar_mail.get_unread_mail_count()
        if "нет" not in mail_info.lower():
            parts.append(mail_info)
    except Exception:
        pass

    # Напутствие
    parts.append("Желаю продуктивного дня, сэр.")

    briefing_text = " ".join(parts)
    log.info("Утренний брифинг подготовлен (%d частей)", len(parts))
    speak(briefing_text)

    state["morning"] = today
    _save_briefing_state(state)


def evening_audit():
    """Сформировать и озвучить вечерний аудит дня."""
    now = geo_now()
    today = now.strftime("%Y-%m-%d")
    state = _load_briefing_state()
    if state.get("evening") == today:
        return  # уже показан сегодня

    _load_work_log()
    today_log = _work_log.get(today, {})

    if not today_log:
        speak("Сэр, не удалось собрать статистику за сегодня. Спокойной ночи.")
        state["evening"] = today
        _save_briefing_state(state)
        return

    parts = []
    # Общее время работы
    total_min = sum(today_log.values())
    hours = total_min // 60
    mins = total_min % 60
    if hours > 0:
        parts.append(f"Сэр, сегодня вы работали {hours} часов {mins} минут.")
    else:
        parts.append(f"Сэр, сегодня вы работали {mins} минут.")

    # Распределение по категориям
    _CATEGORY_LABELS = {
        "код": "написание кода",
        "дизайн": "работа над дизайном",
        "браузер": "работа в браузере",
        "общение": "общение в мессенджерах",
        "музыка": "прослушивание музыки",
        "документы": "работу с документами",
        "видео": "просмотр видео",
        "другое": "прочие задачи",
    }
    sorted_cats = sorted(today_log.items(), key=lambda x: -x[1])
    top_cat = sorted_cats[0] if sorted_cats else None
    if top_cat:
        label = _CATEGORY_LABELS.get(top_cat[0], top_cat[0])
        top_hours = top_cat[1] // 60
        top_mins = top_cat[1] % 60
        time_str = f"{top_hours} ч {top_mins} мин" if top_hours else f"{top_mins} мин"
        parts.append(f"Основное время — {label}: {time_str}.")

    # Выполненные задачи
    done_tasks = get_tasks(status="done")
    if done_tasks:
        parts.append(f"Выполнено задач: {len(done_tasks)}.")

    # Остаток
    open_tasks = get_tasks(status="open")
    if open_tasks:
        parts.append(f"Осталось задач: {len(open_tasks)}.")

    # Потенциальная потеря времени (соцсети, видео — кроме рабочих)
    distract_cats = {"общение", "видео", "музыка"}
    distract_min = sum(today_log.get(c, 0) for c in distract_cats)
    # Учитываем также «браузер» если URL — соцсети (приблизительно)
    if distract_min > 30:
        distract_h = distract_min // 60
        distract_m = distract_min % 60
        time_str = f"{distract_h} ч {distract_m} мин" if distract_h else f"{distract_m} мин"
        parts.append(f"На отвлекающие занятия потрачено {time_str}.")

    parts.append("Хорошей ночи, сэр.")

    audit_text = " ".join(parts)
    log.info("Вечерний аудит подготовлен (%d частей)", len(parts))
    speak(audit_text)

    state["evening"] = today
    _save_briefing_state(state)


def check_briefings():
    """Проверить, нужно ли показать утренний/вечерний брифинг."""
    now = geo_now()
    today = now.strftime("%Y-%m-%d")
    state = _load_briefing_state()

    # Утренний брифинг
    if now.hour >= BRIEFING_MORNING_HOUR and state.get("morning") != today:
        morning_briefing()

    # Вечерний аудит
    if now.hour >= BRIEFING_EVENING_HOUR and state.get("evening") != today:
        evening_audit()
