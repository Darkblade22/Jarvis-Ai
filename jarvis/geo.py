"""Геолокация, часовой пояс и погода.

Основной город — Екатеринбург (UTC+5). Если определить местоположение
не удалось, используется Екатеринбург как fallback.
"""
import logging
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo

import requests

from .config import WEATHER_CITY, DEFAULT_CITY, DEFAULT_TIMEZONE

log = logging.getLogger("jarvis.geo")

_tz = None


def get_timezone():
    """Часовой пояс пользователя (Asia/Yekaterinburg по умолчанию)."""
    global _tz
    if _tz is None:
        try:
            _tz = ZoneInfo(DEFAULT_TIMEZONE)
        except Exception:
            _tz = timezone(timedelta(hours=5))  # UTC+5 fallback
    return _tz


def now():
    """Текущее время в часовом поясе пользователя."""
    return datetime.now(get_timezone())


def now_str(fmt="%H:%M"):
    """Текущее время строкой в часовом поясе пользователя."""
    return now().strftime(fmt)


def detect_city():
    """Определить город по IP. Возвращает имя города или DEFAULT_CITY."""
    try:
        r = requests.get("https://ipapi.co/json/", timeout=5)
        if r.ok:
            data = r.json()
            city = data.get("city", "")
            if city:
                return city
    except Exception as e:
        log.debug("IP-геолокация не удалась: %s", e)
    return DEFAULT_CITY


def get_city():
    """Город пользователя: WEATHER_CITY из конфига -> IP -> Екатеринбург."""
    if WEATHER_CITY:
        return WEATHER_CITY
    return detect_city()


def weather(city=None):
    """Погода в городе. Если город не указан — определяется автоматически."""
    city = city or get_city()
    try:
        r = requests.get(
            f"https://wttr.in/{requests.utils.quote(city)}?format=%t,+%C&lang=ru",
            timeout=8,
        )
        if r.ok and r.text and "Unknown" not in r.text:
            return f"Сейчас за окном {r.text.strip()}"
    except Exception as e:
        log.debug("Погода не получена: %s", e)
    return "Не удалось получить погоду, сэр."


def is_evening():
    """Вечернее ли время (после 21:00)."""
    return now().hour >= 21


def is_night():
    """Ночное ли время (после 23:00 или до 6:00)."""
    h = now().hour
    return h >= 23 or h < 6


def is_morning():
    """Утреннее ли время (с 6 до 12)."""
    return 6 <= now().hour < 12
