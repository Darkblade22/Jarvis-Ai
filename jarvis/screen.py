"""Контекст экрана: анализ активных приложений и контекста работы.

Определяет:
- какое приложение активно прямо сейчас
- к какой категории относится работа (код, дизайн, браузер, общение…)
- какой сайт открыт в браузере (через AppleScript)
- название документа/проекта, над которым работает пользователь

Контекст автоматически используется в SYSTEM_PROMPT при ответах LLM.
"""
import logging
import subprocess
import threading
import time

from .config import SCREEN_CHECK_SEC, SCREEN_CONTEXT_CATEGORIES

log = logging.getLogger("jarvis.screen")

_current = {"app": "", "category": "", "title": "", "url": ""}
_lock = threading.Lock()
_running = False
_thread = None


def _get_active_app():
    """Имя активного приложения через AppleScript."""
    try:
        script = 'tell application "System Events" to get name of first process whose frontmost is true'
        out = subprocess.run(["osascript", "-e", script],
                             capture_output=True, text=True, timeout=3)
        return out.stdout.strip()
    except Exception:
        return ""


def _get_active_window_title(app):
    """Заголовок активного окна приложения."""
    try:
        script = f'tell application "System Events" to tell process "{app}" to get title of front window'
        out = subprocess.run(["osascript", "-e", script],
                             capture_output=True, text=True, timeout=3)
        return out.stdout.strip()
    except Exception:
        return ""


def _get_browser_url(app):
    """URL активной вкладки браузера (Safari / Chrome)."""
    if app == "Safari":
        try:
            script = 'tell application "Safari" to get URL of front document'
            out = subprocess.run(["osascript", "-e", script],
                                 capture_output=True, text=True, timeout=3)
            return out.stdout.strip()
        except Exception:
            pass
    elif app == "Google Chrome":
        try:
            script = 'tell application "Google Chrome" to get URL of active tab of front window'
            out = subprocess.run(["osascript", "-e", script],
                                 capture_output=True, text=True, timeout=3)
            return out.stdout.strip()
        except Exception:
            pass
    return ""


def _categorize(app):
    """Определить категорию работы по имени приложения."""
    for category, apps in SCREEN_CONTEXT_CATEGORIES.items():
        if app in apps:
            return category
    return ""


def _update():
    """Обновить текущий контекст экрана."""
    global _current
    app = _get_active_app()
    if not app:
        return
    category = _categorize(app)
    title = _get_active_window_title(app)
    url = _get_browser_url(app)
    with _lock:
        _current = {"app": app, "category": category, "title": title, "url": url}


def _loop():
    """Фоновый цикл обновления контекста."""
    while _running:
        try:
            _update()
        except Exception as e:
            log.debug("Ошибка screen-обновления: %s", e)
        time.sleep(SCREEN_CHECK_SEC)


def start():
    """Запустить фоновый мониторинг экрана."""
    global _running, _thread
    if _running:
        return
    _running = True
    _update()  # первое обновление сразу
    _thread = threading.Thread(target=_loop, daemon=True)
    _thread.start()
    log.info("Screen-контекст запущен")


def stop():
    """Остановить мониторинг экрана."""
    global _running
    _running = False


def get_context():
    """Текущий контекст экрана (dict: app, category, title, url)."""
    with _lock:
        return dict(_current)


def get_context_str():
    """Контекст экрана строкой для injection в SYSTEM_PROMPT."""
    ctx = get_context()
    parts = []
    if ctx["app"]:
        parts.append(f"активное приложение: {ctx['app']}")
    if ctx["category"]:
        parts.append(f"категория работы: {ctx['category']}")
    if ctx["title"]:
        parts.append(f"заголовок окна: {ctx['title']}")
    if ctx["url"]:
        url_class = classify_url(ctx["url"])
        parts.append(f"открытый сайт: {ctx['url']}")
        if url_class:
            parts.append(f"тип сайта: {url_class}")
    if not parts:
        return ""
    return "Контекст экрана пользователя — " + ", ".join(parts) + "."


# --- Классификация URL ---

_SOCIAL_DOMAINS = (
    "vk.com", "instagram.com", "facebook.com", "twitter.com", "x.com",
    "tiktok.com", "reddit.com", "tumblr.com",
)
_WORK_DOMAINS = (
    "github.com", "gitlab.com", "figma.com", "notion.so", "trello.com",
    "jira.", "linear.app", "asana.com", "slack.com", "teams.microsoft.com",
)
_VIDEO_DOMAINS = (
    "youtube.com", "youtu.be", "vimeo.com", "rutube.ru",
)
_NEWS_DOMAINS = (
    "habr.com", "vc.ru", "meduza.io", "rbc.ru", "tass.ru",
)


def classify_url(url):
    """Классифицировать URL: работа, соцсети, видео, новости, другое."""
    low = url.lower()
    if any(d in low for d in _SOCIAL_DOMAINS):
        return "социальные сети"
    if any(d in low for d in _WORK_DOMAINS):
        return "рабочий инструмент"
    if any(d in low for d in _VIDEO_DOMAINS):
        return "видео"
    if any(d in low for d in _NEWS_DOMAINS):
        return "новости"
    return "другое"


def is_social_media():
    """Открыты ли соцсети в браузере?"""
    ctx = get_context()
    return classify_url(ctx.get("url", "")) == "социальные сети"


def is_work_site():
    """Открыт ли рабочий инструмент?"""
    ctx = get_context()
    return classify_url(ctx.get("url", "")) == "рабочий инструмент"


def is_working_on_code():
    """Пользователь пишет код?"""
    return get_context()["category"] == "код"


def is_in_browser():
    """Пользователь в браузере?"""
    return get_context()["category"] == "браузер"


def is_watching_video():
    """Пользователь смотрит видео?"""
    ctx = get_context()
    return ctx["category"] == "видео" or "youtube" in ctx.get("url", "").lower()


def is_in_communication():
    """Пользователь в мессенджере/почте?"""
    return get_context()["category"] == "общение"
