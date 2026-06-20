"""Браузерный агент: управление Safari/Chrome через AppleScript.

Возможности:
- открыть URL / поиск в Google
- получить URL и заголовок активной вкладки
- получить текст страницы
- выполнить JavaScript на странице
- собрать данные со страницы (заголовки, ссылки, контакты)
- заполнить форму (через JS)
- цепочка действий (макрос)

Не требует внешних зависимостей — использует встроенный AppleScript.
"""
import logging
import subprocess

import requests

log = logging.getLogger("jarvis.browser_agent")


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


def get_active_browser():
    """Какой браузер активен: 'Safari', 'Google Chrome' или None."""
    app = _osa('tell application "System Events" to get name of first process whose frontmost is true')
    if app in ("Safari", "Google Chrome"):
        return app
    return None


def get_current_url():
    """URL активной вкладки браузера."""
    browser = get_active_browser()
    if browser == "Safari":
        return _osa('tell application "Safari" to get URL of front document')
    if browser == "Google Chrome":
        return _osa('tell application "Google Chrome" to get URL of active tab of front window')
    return ""


def get_current_title():
    """Заголовок активной вкладки."""
    browser = get_active_browser()
    if browser == "Safari":
        return _osa('tell application "Safari" to get name of front document')
    if browser == "Google Chrome":
        return _osa('tell application "Google Chrome" to get title of active tab of front window')
    return ""


def open_url(url):
    """Открыть URL в браузере (Safari предпочтительнее)."""
    subprocess.run(["open", url])
    log.info("Открыт URL: %s", url)


def search_google(query):
    """Открыть поиск Google в браузере."""
    url = "https://www.google.com/search?q=" + requests.utils.quote(query)
    open_url(url)
    return f"Ищу: {query}"


def execute_js(js_code, browser=None):
    """Выполнить JavaScript на активной странице.

    Возвращает результат выполнения (строка).
    """
    if browser is None:
        browser = get_active_browser()
    if not browser:
        return ""

    # Экранируем JS для AppleScript
    escaped = js_code.replace('"', '\\"').replace("\\", "\\\\")
    if browser == "Safari":
        return _osa(f'tell application "Safari" to do JavaScript "{escaped}" in front document')
    if browser == "Google Chrome":
        return _osa(f'tell application "Google Chrome" to execute active tab of front window javascript "{escaped}"')
    return ""


def get_page_text():
    """Получить текст активной страницы (через JS)."""
    js = "document.body.innerText.substring(0, 3000)"
    return execute_js(js)


def get_page_links():
    """Получить ссылки со страницы (до 20)."""
    js = ("Array.from(document.querySelectorAll('a[href]'))"
          ".slice(0, 20)"
          ".map(a => a.href + ' | ' + a.innerText.trim())"
          ".join('\\n')")
    result = execute_js(js)
    if not result:
        return []
    return [line for line in result.split("\n") if line.strip()]


def get_page_contacts():
    """Извлечь контакты (email, телефон) со страницы."""
    text = get_page_text()
    import re
    emails = re.findall(r'[\w.+-]+@[\w-]+\.[\w.-]+', text)
    phones = re.findall(r'(?:\+7|8)[\s(]*\d{3}[\s)]*\d{3}[\s-]*\d{2}[\s-]*\d{2}', text)
    return {"emails": list(set(emails))[:10], "phones": list(set(phones))[:10]}


def fill_form_field(selector, value):
    """Заполнить поле формы по CSS-селектору."""
    escaped_value = value.replace('"', '\\"')
    js = f'var el = document.querySelector("{selector}"); if(el){{el.value="{escaped_value}"; el.dispatchEvent(new Event("input"));}}'
    execute_js(js)
    return f"Заполнил поле {selector}"


def click_element(selector):
    """Кликнуть элемент по CSS-селектору."""
    js = f'var el = document.querySelector("{selector}"); if(el){{el.click();}}'
    execute_js(js)
    return f"Кликнул {selector}"


def scroll_page(direction="down"):
    """Прокрутить страницу."""
    amount = "500" if direction == "down" else "-500"
    execute_js(f"window.scrollBy(0, {amount})")
    return f"Прокрутил {direction}"


def collect_data(query, max_items=20):
    """Цепочка: открыть поиск Google → собрать результаты.

    Открывает Google, ждёт загрузку, извлекает заголовки и ссылки
    из результатов поиска.
    """
    search_google(query)

    # Ждём загрузки страницы
    import time
    time.sleep(3)

    # Извлекаем результаты поиска через JS
    js = (
        "Array.from(document.querySelectorAll('h3'))"
        ".slice(0, " + str(max_items) + ")"
        ".map(h => h.innerText + ' ::: ' + (h.closest('a') ? h.closest('a').href : ''))"
        ".join('\\n')"
    )
    result = execute_js(js)
    if not result:
        return "Не удалось собрать результаты, сэр."

    items = []
    for line in result.split("\n"):
        if ":::" in line:
            title, url = line.split(":::", 1)
            items.append({"title": title.strip(), "url": url.strip()})

    if not items:
        return "Ничего не найдено, сэр."

    # Формируем текстовый отчёт
    lines = []
    for i, item in enumerate(items[:max_items], 1):
        lines.append(f"{i}. {item['title']}")
    return f"Нашёл {len(items)} результатов, сэр: " + ". ".join(lines[:5]) + "."
