"""Актуальные новости через RSS-фиды.

Категории: ИИ, нейросети, технологии, IT-индустрия, стартапы, бизнес.
Фильтрация: только релевантные статьи по ключевым словам, мусор отсекается.
Кэширование на NEWS_CACHE_SEC секунд.
"""
import logging
import time
import xml.etree.ElementTree as ET

import requests

from .config import (
    NEWS_BLOCKLIST, NEWS_CACHE_SEC, NEWS_KEYWORDS,
    NEWS_MAX_ITEMS, NEWS_RSS_FEEDS,
)

log = logging.getLogger("jarvis.news")

_cache = {"time": 0, "text": ""}


def _is_relevant(title):
    """Подходит ли заголовок под наши категории (ИИ/IT/бизнес/технологии)."""
    low = title.lower()
    # Сначала проверяем блок-лист — если есть стоп-слово, отбрасываем
    if any(bl in low for bl in NEWS_BLOCKLIST):
        return False
    # Потом проверяем наличие хотя бы одного ключевого слова
    if any(kw in low for kw in NEWS_KEYWORDS):
        return True
    return False


def _fetch_feed(url):
    """Скачать и распарсить один RSS-фид. Возвращает отфильтрованные заголовки."""
    try:
        r = requests.get(url, timeout=8,
                         headers={"User-Agent": "Jarvis/1.0"})
        if not r.ok:
            return []
        root = ET.fromstring(r.content)
        items = []
        for item in root.iter("item"):
            title = item.findtext("title", "").strip()
            if title and _is_relevant(title):
                items.append(title)
        return items
    except Exception as e:
        log.debug("RSS %s не получен: %s", url, e)
        return []


def get_news(force=False, personalized=False):
    """Краткая сводка новостей. Кэшируется на NEWS_CACHE_SEC секунд.

    personalized=True — фильтровать новости по ключевым словам из
    долговременной памяти пользователя (проекты, цели, факты).
    """
    now = time.time()
    if not force and _cache["text"] and now - _cache["time"] < NEWS_CACHE_SEC:
        return _cache["text"]

    all_titles = []
    for url, category in NEWS_RSS_FEEDS:
        titles = _fetch_feed(url)[:4]  # до 4 статей с каждого источника
        for t in titles:
            all_titles.append((t, category))

    if not all_titles:
        _cache["time"] = now
        _cache["text"] = "Не удалось получить новости, сэр. Проверьте подключение к интернету."
        return _cache["text"]

    # Персонализация: фильтруем по ключевым словам из памяти
    if personalized:
        try:
            from .memory_store import get_facts, get_projects, get_goals
            keywords = []
            for p in get_projects():
                keywords.extend(p["name"].lower().split())
            for g in get_goals():
                keywords.extend(g["text"].lower().split()[:3])
            for f in get_facts()[:5]:
                keywords.extend(f.lower().split()[:3])
            keywords = [k for k in keywords if len(k) > 3][:10]
            if keywords:
                personalized_titles = []
                for title, cat in all_titles:
                    if any(kw in title.lower() for kw in keywords):
                        personalized_titles.append((title, cat))
                if personalized_titles:
                    all_titles = personalized_titles + all_titles  # приоритет
        except Exception:
            pass  # не критично

    # Формируем краткую сводку
    lines = []
    for i, (title, cat) in enumerate(all_titles[:NEWS_MAX_ITEMS], 1):
        lines.append(f"{i}. {title}")

    summary = "Последние новости, сэр. " + ". ".join(lines) + "."
    _cache["time"] = now
    _cache["text"] = summary
    log.info("Новостей получено: %d (отфильтровано)", len(all_titles))
    return summary


def is_news_request(text):
    """Проверяет, запрос ли это новостей."""
    triggers = (
        "новости", "что нового", "что произошло",
        "последние новости", "событи", "что случилось",
    )
    return any(t in text for t in triggers)
