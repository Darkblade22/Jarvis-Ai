"""Автоматический веб-поиск для актуальных данных и управление браузером.

Если пользователь спрашивает о данных, которые меняются со временем
(курсы валют, цены, результаты матчей, погода, популярность),
Джарвис автоматически ищет информацию и открывает браузер с результатом.
"""
import logging
import subprocess

import requests

from .config import WEB_LOOKUP_TRIGGERS

log = logging.getLogger("jarvis.webtools")


def needs_web_lookup(text):
    """Требует ли запрос актуальных данных из интернета."""
    return any(t in text for t in WEB_LOOKUP_TRIGGERS)


def open_browser_search(query):
    """Открыть браузер с поиском Google по запросу."""
    query = query.strip(" ,.!?")
    if not query:
        return "Что найти, сэр?"
    url = "https://www.google.com/search?q=" + requests.utils.quote(query)
    subprocess.run(["open", url])
    log.info("Открыт поиск: %s", query)
    return f"Ищу: {query}"


def open_url(url):
    """Открыть конкретный URL в браузере."""
    subprocess.run(["open", url])
    log.info("Открыт URL: %s", url)


# Прямые URL для частых запросов — мгновенный результат без поиска.
_QUICK_LINKS = {
    "доллар": "https://www.google.com/search?q=курс+доллара+сегодня",
    "евро": "https://www.google.com/search?q=курс+евро+сегодня",
    "биткоин": "https://www.google.com/search?q=курс+биткоина+сегодня",
    "btc": "https://www.google.com/search?q=bitcoin+price+today",
    "погода": "https://yandex.ru/pogoda/yekaterinburg",
    "прогноз": "https://yandex.ru/pogoda/yekaterinburg",
}


def smart_search(text):
    """Умный поиск: для известных запросов — прямой URL, иначе Google.

    Возвращает строку-ответ для озвучки.
    """
    low = text.lower()

    # Проверяем прямые ссылки
    for keyword, url in _QUICK_LINKS.items():
        if keyword in low:
            open_url(url)
            return f"Открываю актуальные данные по запросу «{keyword}», сэр."

    # Общий случай — поиск через Google
    # Очищаем от командных слов
    query = low
    for w in ("джарвис", "скажи", "покажи", "узнай", "какой", "какая",
              "сколько", "найди", "найти"):
        query = query.replace(w, "")
    query = query.strip(" ,.!?")

    return open_browser_search(query)
