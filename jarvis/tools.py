"""Tool-calling агент: LLM сама выбирает инструмент через Ollama tools API.

Объединяет локальные команды и shell-агента: вместо жёстких регулярок LLM
получает набор функций (open_app, web_search, set_timer, run_shell, ...) и
сама решает, что вызвать. Если ни один инструмент не подходит — отвечает
как обычный чат-ассистент.

Fallback: при ошибке tool-calling отвечаем обычным ask() (jarvis/llm.py).
"""
import logging

import requests

from . import commands as cmd
from . import memory_store
from . import calendar_mail
from . import youtube
from . import browser_agent
from . import screen
from .agent import CONFIRM_WORDS, is_dangerous
from .config import (
    LLM_KEEP_ALIVE, LLM_MAX_TOKENS, LLM_MODEL, LLM_NUM_THREAD,
    LLM_TEMPERATURE, LLM_TIMEOUT,
    MAX_HISTORY, OLLAMA_URL, SYSTEM_PROMPT,
)
from .llm import _strip_think
from .news import get_news
from .stt import listen_utterance, transcribe
from .tts import speak
from .webtools import smart_search

log = logging.getLogger("jarvis.tools")

# Уникальные имена приложений macOS для enum в схеме open_app.
_APP_NAMES = sorted(set(cmd.APPS.values()))

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "open_app",
            "description": "Открыть приложение на macOS.",
            "parameters": {
                "type": "object",
                "properties": {"app": {"type": "string", "enum": _APP_NAMES}},
                "required": ["app"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "web_search",
            "description": "Найти запрос в интернете (открыть Google).",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_news",
            "description": "Получить краткую сводку последних новостей (ИИ, технологии, IT, стартапы).",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "smart_web_search",
            "description": (
                "Умный поиск актуальных данных в интернете: курсы валют, цены, "
                "результаты матчей, популярность, последние события. "
                "Открывает браузер с готовым результатом."
            ),
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string", "description": "что искать"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "set_timer",
            "description": "Поставить таймер на N минут.",
            "parameters": {
                "type": "object",
                "properties": {"minutes": {"type": "integer"}},
                "required": ["minutes"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_weather",
            "description": "Узнать текущую погоду за окном.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "set_volume",
            "description": "Установить громкость в процентах (0-100).",
            "parameters": {
                "type": "object",
                "properties": {"level": {"type": "integer", "minimum": 0, "maximum": 100}},
                "required": ["level"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "change_volume",
            "description": "Сделать громче или тише на шаг.",
            "parameters": {
                "type": "object",
                "properties": {"direction": {"type": "string", "enum": ["up", "down"]}},
                "required": ["direction"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "mute",
            "description": "Выключить или включить звук.",
            "parameters": {
                "type": "object",
                "properties": {"enabled": {"type": "boolean"}},
                "required": ["enabled"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "lock_screen",
            "description": "Заблокировать экран.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "sleep",
            "description": "Перевести Mac в спящий режим.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "screenshot",
            "description": "Сделать скриншот и сохранить на рабочий стол.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_battery",
            "description": "Узнать заряд батареи в процентах.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "play_song",
            "description": "Найти и включить конкретную песню в Яндекс Музыке.",
            "parameters": {
                "type": "object",
                "properties": {"name": {"type": "string"}},
                "required": ["name"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "media_control",
            "description": "Управлять воспроизведением музыки.",
            "parameters": {
                "type": "object",
                "properties": {"action": {"type": "string", "enum": ["pause", "play", "next", "prev"]}},
                "required": ["action"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_time",
            "description": "Узнать текущее время.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_date",
            "description": "Узнать сегодняшнюю дату.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_shell",
            "description": (
                "Выполнить произвольную shell-команду на macOS. ИСПОЛЬЗОВАТЬ В ПОСЛЕДНЮЮ "
                "ОЧЕРЕДЬ — только если задача не покрывается другими инструментами. "
                "Требует голосового подтверждения пользователя; опасные команды блокируются."
            ),
            "parameters": {
                "type": "object",
                "properties": {"command": {"type": "string"}},
                "required": ["command"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "cancel_timer",
            "description": "Отменить активный таймер.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "set_reminder",
            "description": "Поставить напоминание через N минут с текстом.",
            "parameters": {
                "type": "object",
                "properties": {
                    "text": {"type": "string", "description": "О чём напомнить"},
                    "minutes": {"type": "integer", "description": "через сколько минут"},
                },
                "required": ["text", "minutes"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "minimize_window",
            "description": "Свернуть окно приложения (или активное окно).",
            "parameters": {
                "type": "object",
                "properties": {"app": {"type": "string", "description": "имя процесса macOS или пусто для активного"}},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_dir",
            "description": "Показать список файлов в каталоге.",
            "parameters": {
                "type": "object",
                "properties": {"path": {"type": "string", "description": "путь (по умолчанию домашний каталог)"}},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_file",
            "description": "Прочитать содержимое короткого текстового файла.",
            "parameters": {
                "type": "object",
                "properties": {"path": {"type": "string"}},
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "write_file",
            "description": "Записать текст в файл.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "content": {"type": "string"},
                },
                "required": ["path", "content"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "remember_fact",
            "description": "Запомнить факт о пользователе (проект, клиент, предпочтение).",
            "parameters": {
                "type": "object",
                "properties": {"text": {"type": "string"}},
                "required": ["text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_project",
            "description": "Сохранить новый проект в память.",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "description": {"type": "string"},
                },
                "required": ["name"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_task",
            "description": "Добавить задачу в список дел.",
            "parameters": {
                "type": "object",
                "properties": {
                    "text": {"type": "string"},
                    "priority": {"type": "string", "enum": ["high", "normal", "low"]},
                },
                "required": ["text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "complete_task",
            "description": "Отметить задачу выполненной.",
            "parameters": {
                "type": "object",
                "properties": {"text": {"type": "string"}},
                "required": ["text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_goal",
            "description": "Добавить цель в память.",
            "parameters": {
                "type": "object",
                "properties": {"text": {"type": "string"}},
                "required": ["text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_calendar_events",
            "description": "Получить события календаря на сегодня или ближайшие.",
            "parameters": {
                "type": "object",
                "properties": {
                    "when": {"type": "string", "enum": ["today", "upcoming"],
                             "description": "today — на сегодня, upcoming — ближайшие"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_mail",
            "description": "Получить последние письма или количество непрочитанных.",
            "parameters": {
                "type": "object",
                "properties": {
                    "type": {"type": "string", "enum": ["recent", "unread"],
                             "description": "recent — последние, unread — количество непрочитанных"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "summarize_youtube",
            "description": "Краткий пересказ YouTube видео по URL активной вкладки.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "collect_web_data",
            "description": (
                "Открыть поиск в браузере и собрать результаты (заголовки, ссылки). "
                "Например: найти 20 монтажеров и собрать контакты."
            ),
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_screen_context",
            "description": "Узнать, что сейчас открыто на экране (приложение, сайт, категория).",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "create_calendar_event",
            "description": "Создать событие в календаре macOS.",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "название события"},
                    "date": {"type": "string", "description": "дата в формате DD.MM.YYYY"},
                    "time": {"type": "string", "description": "время в формате HH:MM"},
                    "duration_min": {"type": "integer", "description": "длительность в минутах"},
                },
                "required": ["title", "date", "time"],
            },
        },
    },
]


# --- Исполнители инструментов ---

def _t_open_app(app):
    import subprocess
    subprocess.run(["open", "-a", app])
    return f"Открываю {app}, сэр."


def _t_web_search(query):
    return cmd._web_search(query)


def _t_get_news():
    return get_news()


def _t_smart_web_search(query):
    return smart_search(query)


def _t_set_timer(minutes):
    return cmd._set_timer(f"таймер на {minutes} минут")


def _t_cancel_timer():
    return cmd._cancel_timer()


def _t_set_reminder(text, minutes):
    return cmd._set_reminder(f"напомни через {minutes} минут {text}")


def _t_minimize_window(app=""):
    return cmd.minimize_window(app if app else None)


def _t_list_dir(path="~"):
    return cmd.list_dir(path)


def _t_read_file(path):
    return cmd.read_file(path)


def _t_write_file(path, content):
    return cmd.write_file(path, content)


def _t_remember_fact(text):
    return memory_store.add_fact(text)


def _t_add_project(name, description=""):
    return memory_store.add_project(name, description)


def _t_add_task(text, priority="normal"):
    return memory_store.add_task(text, priority)


def _t_complete_task(text):
    return memory_store.complete_task(text)


def _t_add_goal(text):
    return memory_store.add_goal(text)


def _t_get_calendar_events(when="today"):
    if when == "upcoming":
        return calendar_mail.get_upcoming_events()
    return calendar_mail.get_today_events()


def _t_get_mail(type="recent"):
    if type == "unread":
        return calendar_mail.get_unread_mail_count()
    return calendar_mail.get_recent_mail()


def _t_summarize_youtube():
    url = screen.get_context().get("url", "")
    if url and youtube.is_youtube_url(url):
        return youtube.summarize_video(url)
    return "Откройте видео в браузере и спросите снова, сэр."


def _t_collect_web_data(query):
    return browser_agent.collect_data(query)


def _t_get_screen_context():
    ctx = screen.get_context()
    parts = []
    if ctx["app"]:
        parts.append(f"Активное приложение: {ctx['app']}")
    if ctx["category"]:
        parts.append(f"Категория: {ctx['category']}")
    if ctx["url"]:
        parts.append(f"Сайт: {ctx['url']}")
    if ctx["title"]:
        parts.append(f"Заголовок: {ctx['title']}")
    if not parts:
        return "Не удалось определить контекст экрана, сэр."
    return ", ".join(parts) + "."


def _t_create_calendar_event(title, date, time, duration_min=60):
    return calendar_mail.create_event(title, date, time, duration_min)


def _t_get_weather():
    return cmd._weather()


def _t_set_volume(level):
    level = max(0, min(100, int(level)))
    cmd._osa(f"set volume output volume {level}")
    return f"Громкость {level} процентов."


def _t_change_volume(direction):
    delta = "+ 15" if direction == "up" else "- 15"
    cmd._osa(f"set volume output volume (output volume of (get volume settings) {delta})")
    return "Делаю громче, сэр." if direction == "up" else "Делаю тише, сэр."


def _t_mute(enabled):
    cmd._osa("set volume with output muted" if enabled else "set volume without output muted")
    return "Звук выключен." if enabled else "Звук включён."


def _t_lock_screen():
    import subprocess
    subprocess.run(["/System/Library/CoreServices/Menu Extras/User.menu/"
                    "Contents/Resources/CGSession", "-suspend"])
    return "Блокирую экран, сэр."


def _t_sleep():
    cmd._osa('tell application "System Events" to sleep')
    return "Перехожу в спящий режим."


def _t_screenshot():
    import os
    import subprocess
    from datetime import datetime
    path = os.path.expanduser(
        "~/Desktop/jarvis_" + datetime.now().strftime("%H%M%S") + ".png")
    subprocess.run(["screencapture", path])
    return "Скриншот сохранён на рабочий стол."


def _t_get_battery():
    return cmd._battery()


def _t_play_song(name):
    return cmd._play_song(name)


def _t_media_control(action):
    key = {"pause": cmd.NX_KEYTYPE_PLAY, "play": cmd.NX_KEYTYPE_PLAY,
           "next": cmd.NX_KEYTYPE_NEXT, "prev": cmd.NX_KEYTYPE_PREV}[action]
    cmd._media_key(key)
    return {"pause": "Пауза.", "play": "Включаю музыку.",
            "next": "Следующий трек.", "prev": "Предыдущий трек."}[action]


def _t_get_time():
    from datetime import datetime
    return "Сейчас " + datetime.now().strftime("%H:%M")


def _t_get_date():
    from datetime import datetime
    now = datetime.now()
    return f"Сегодня {now.day} {cmd._MONTHS[now.month - 1]}."


def _t_run_shell(command):
    """Shell-инструмент: с проверкой опасности и голосовым подтверждением."""
    command = command.strip().strip("`").strip()
    if not command:
        return "Не смог придумать команду, сэр."
    if is_dangerous(command):
        log.warning("ОТКЛОНЕНО (опасно): %s", command)
        return "Эта команда выглядит опасной, я её не выполню, сэр."
    log.info("Предлагаю команду: %s", command)
    speak("Собираюсь выполнить команду. Подтвердите?")
    confirm = listen_utterance(max_seconds=6)
    ctext = transcribe(confirm).lower() if confirm else ""
    if not any(w in ctext for w in CONFIRM_WORDS):
        return "Отменено, сэр."
    import subprocess
    try:
        out = subprocess.run(command, shell=True, capture_output=True,
                             text=True, timeout=30)
        result = (out.stdout or out.stderr).strip()
        log.info("Результат: %s", result or "(пусто)")
        return "Готово, сэр." if not result else "Готово. " + result[:200]
    except Exception as e:
        log.error("Ошибка shell: %s", e)
        return "Не удалось выполнить, сэр."


EXECUTORS = {
    "open_app": _t_open_app,
    "web_search": _t_web_search,
    "get_news": _t_get_news,
    "smart_web_search": _t_smart_web_search,
    "set_timer": _t_set_timer,
    "cancel_timer": _t_cancel_timer,
    "set_reminder": _t_set_reminder,
    "get_weather": _t_get_weather,
    "set_volume": _t_set_volume,
    "change_volume": _t_change_volume,
    "mute": _t_mute,
    "lock_screen": _t_lock_screen,
    "sleep": _t_sleep,
    "screenshot": _t_screenshot,
    "get_battery": _t_get_battery,
    "play_song": _t_play_song,
    "media_control": _t_media_control,
    "get_time": _t_get_time,
    "get_date": _t_get_date,
    "run_shell": _t_run_shell,
    "minimize_window": _t_minimize_window,
    "list_dir": _t_list_dir,
    "read_file": _t_read_file,
    "write_file": _t_write_file,
    "remember_fact": _t_remember_fact,
    "add_project": _t_add_project,
    "add_task": _t_add_task,
    "complete_task": _t_complete_task,
    "add_goal": _t_add_goal,
    "get_calendar_events": _t_get_calendar_events,
    "get_mail": _t_get_mail,
    "summarize_youtube": _t_summarize_youtube,
    "collect_web_data": _t_collect_web_data,
    "get_screen_context": _t_get_screen_context,
    "create_calendar_event": _t_create_calendar_event,
}


def execute(name, arguments):
    """Вызвать инструмент по имени. Возвращает строку-ответ для озвучки."""
    fn = EXECUTORS.get(name)
    if fn is None:
        return f"Инструмент {name} мне неизвестен, сэр."
    try:
        return fn(**(arguments or {}))
    except TypeError:
        # аргументы не подошли — попробуем без них
        try:
            return fn()
        except Exception as e:
            log.error("Ошибка инструмента %s: %s", name, e)
            return "Не удалось выполнить, сэр."
    except Exception as e:
        log.error("Ошибка инструмента %s: %s", name, e)
        return "Не удалось выполнить, сэр."


def ask_with_tools(history, user_text, context_prompt="", max_rounds=3):
    """Многоэтапный tool-calling. history — список сообщений диалога (mutated).

    context_prompt — дополнительный контекст (экран, память, эмоции).

    LLM может вызвать инструменты, получить результаты, вызвать ещё —
    до max_rounds раундов. Если после раунда нет tool_calls — отвечаем чатом.

    Возвращает dict:
      {"content": str}            — обычный ответ ассистента
      {"tool_results": [str,...]} — выполнены инструменты, озвучить результаты
    """
    system = SYSTEM_PROMPT
    if context_prompt:
        system = SYSTEM_PROMPT + " " + context_prompt

    # Копия истории для раундов tool-calling (не портим основную)
    round_messages = list(history) + [{"role": "user", "content": user_text}]
    all_results = []

    for round_num in range(max_rounds):
        messages = [{"role": "system", "content": system}] + round_messages
        try:
            r = requests.post(
                f"{OLLAMA_URL}/api/chat",
                json={
                    "model": LLM_MODEL,
                    "messages": messages,
                    "stream": False,
                    "think": False,
                    "keep_alive": LLM_KEEP_ALIVE,
                    "tools": TOOLS,
                    "options": {
                        "num_predict": LLM_MAX_TOKENS,
                        "temperature": LLM_TEMPERATURE,
                        "num_thread": LLM_NUM_THREAD,
                    },
                },
                timeout=LLM_TIMEOUT,
            )
            msg = r.json().get("message", {})
        except Exception as e:
            log.error("Ошибка tool-calling (раунд %d): %s", round_num, e)
            if all_results:
                break
            return {"content": "Связь с мозгом потеряна, сэр. Запущен ли Ollama?"}

        tool_calls = msg.get("tool_calls") or []
        if not tool_calls:
            # LLM не вызывает инструменты — это финальный ответ
            content = _strip_think((msg.get("content") or "").strip())
            history.append({"role": "user", "content": user_text})
            history.append({"role": "assistant", "content": content})
            if len(history) > MAX_HISTORY:
                del history[:len(history) - MAX_HISTORY]
            if all_results:
                # Был tool-calling + финальный текст — озвучиваем и то, и то
                if content:
                    all_results.append(content)
                return {"tool_results": all_results}
            return {"content": content}

        # Выполняем инструменты
        for tc in tool_calls:
            fn = tc.get("function", {})
            name = fn.get("name", "")
            args = fn.get("arguments", {}) or {}
            log.info("раунд %d: инструмент %s(%s)", round_num, name, args)
            result = execute(name, args)
            all_results.append(result)
            # Добавляем результат в контекст раунда для следующей итерации
            round_messages.append({
                "role": "assistant",
                "content": f"Инструмент {name} выполнен: {result}",
            })

    # Исчерпали раунды, но были tool_calls — возвращаем результаты
    if all_results:
        history.append({"role": "user", "content": user_text})
        history.append({"role": "assistant", "content": " ".join(all_results)})
        if len(history) > MAX_HISTORY:
            del history[:len(history) - MAX_HISTORY]
        return {"tool_results": all_results}

    content = _strip_think((msg.get("content") or "").strip())
    history.append({"role": "user", "content": user_text})
    history.append({"role": "assistant", "content": content})
    if len(history) > MAX_HISTORY:
        del history[:len(history) - MAX_HISTORY]
    return {"content": content}
