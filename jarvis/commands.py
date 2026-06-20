"""Локальные команды управления Mac (без участия LLM).

Команды регистрируются декоратором @command — добавить новую можно,
не трогая огромный if-else. Порядок регистрации = порядок проверки.
"""
import logging
import os
import re
import subprocess
import threading
from datetime import datetime

import requests

from . import state
from .config import PLAY_BTN_OFFSET, SEARCH_LOAD_SEC, WEATHER_CITY
from .geo import now as geo_now, get_city, weather as get_weather
from .news import get_news, is_news_request
from .webtools import needs_web_lookup, smart_search
from . import memory_store
from . import calendar_mail
from . import youtube
from . import browser_agent
from . import screen
from .macos_utils import osa as _osa, notify as _notify
from .tts import speak

log = logging.getLogger("jarvis.commands")

_COMMANDS = []


def command(func):
    """Декоратор: регистрирует функцию-обработчик команды.

    Функция принимает lower()-текст, возвращает ответ (str) или None
    (команда не сработала — передаём следующей). Пустая строка = действие
    уже озвучилось внутри (например, сцена).
    """
    _COMMANDS.append(func)
    return func


def handle_command(text):
    """Прогоняет текст по всем зарегистрированным командам."""
    t = text.lower()
    for cmd in _COMMANDS:
        result = cmd(t)
        if result is not None:
            return result
    return None


# --- Вспомогательные функции macOS ---
# _osa импортируется из macos_utils (см. импорт вверху)


# --- Приложения ---

# Ключ (что слышим) -> имя приложения в macOS (open -a)
APPS = {
    "сафари": "Safari", "safari": "Safari", "браузер": "Safari", "браузор": "Safari",
    "телеграм": "Telegram", "telegram": "Telegram",
    "хром": "Google Chrome", "chrome": "Google Chrome",
    "вс код": "Visual Studio Code", "vs code": "Visual Studio Code",
    "vscode": "Visual Studio Code", "вискод": "Visual Studio Code",
    "файндер": "Finder", "finder": "Finder", "проводник": "Finder",
    "заметки": "Notes", "notes": "Notes",
    "почта": "Mail",
    "калькулятор": "Calculator",
    "музыка": "Яндекс Музыка", "яндекс музыка": "Яндекс Музыка", "яндекс": "Яндекс Музыка",
    "spotify": "Spotify", "спотифай": "Spotify",
    "терминал": "Terminal",
    "настройки": "System Settings",
}

# Слова-триггеры открытия (подстрока ловит "откройте", "открой", "запусти")
OPEN_WORDS = ("откр", "запусти", "запуск", "включи", "open", "запус")


def _open_app(t):
    for keyword, app in APPS.items():
        if keyword in t:
            subprocess.run(["open", "-a", app])
            return f"Открываю {app}, сэр."
    return None


# --- Погода ---

def _weather():
    return get_weather()


# --- Новости ---

def _news():
    return get_news()


# --- Таймер ---

# Активные таймеры — чтобы можно было отменить.
_active_timers = []


def _set_timer(t):
    m = re.search(r"(\d+)", t)
    if not m:
        return "На сколько минут поставить таймер, сэр?"
    minutes = int(m.group(1))
    timer = threading.Timer(
        minutes * 60,
        lambda: _timer_done(minutes),
    )
    timer.daemon = True
    _active_timers.append(timer)
    timer.start()
    return f"Таймер на {minutes} минут установлен, сэр."


def _timer_done(minutes):
    """Срабатывание таймера — озвучить и убрать из списка."""
    speak(f"Сэр, таймер на {minutes} минут завершён.")
    _active_timers.clear()


def _cancel_timer():
    if not _active_timers:
        return "Нет активных таймеров, сэр."
    for timer in _active_timers:
        timer.cancel()
    _active_timers.clear()
    return "Таймер отменён, сэр."


# --- Напоминания ---

_active_reminders = []


def _set_reminder(t):
    """«напомни через 10 минут купить молоко» / «напомни через 2 часа позвонить»."""
    m = re.search(r"через\s+(\d+)\s*(минут|час|секунд)", t)
    if not m:
        return None
    amount = int(m.group(1))
    unit = m.group(2)
    # текст напоминания — всё после времени
    text_after = re.split(r"через\s+\d+\s*(?:минут\w*|час\w*|секунд\w*)", t, maxsplit=1)
    what = text_after[1].strip(" ,.!?") if len(text_after) > 1 else ""

    if "секунд" in unit:
        seconds = amount
        label = f"{amount} секунд"
    elif "час" in unit:
        seconds = amount * 3600
        label = f"{amount} часов"
    else:
        seconds = amount * 60
        label = f"{amount} минут"

    msg = what or "напоминание"
    timer = threading.Timer(
        seconds,
        lambda: _reminder_done(msg),
    )
    timer.daemon = True
    _active_reminders.append(timer)
    timer.start()
    return f"Напомню через {label}: {msg}, сэр."


def _reminder_done(msg):
    speak(f"Сэр, напоминание: {msg}.")
    try:
        _active_reminders.pop(0)
    except IndexError:
        pass


# --- Поиск ---

def _web_search(query):
    query = query.strip(" ,.!?")
    if not query:
        return "Что найти, сэр?"
    subprocess.run(["open", "https://www.google.com/search?q=" + requests.utils.quote(query)])
    return f"Ищу: {query}"


# --- Музыка (Яндекс Музыка) ---

# Коды системных media-клавиш
NX_KEYTYPE_PLAY = 16
NX_KEYTYPE_NEXT = 17
NX_KEYTYPE_PREV = 18


def _media_key(key):
    """Послать системную media-клавишу (play/next/prev). Работает глобально."""
    import Quartz
    from AppKit import NSEvent, NSSystemDefined
    for is_down in (0xA, 0xB):  # key down, затем key up
        data1 = (key << 16) | (is_down << 8)
        flags = 0xA00 if is_down == 0xA else 0xB00
        ev = NSEvent.otherEventWithType_location_modifierFlags_timestamp_windowNumber_context_subtype_data1_data2_(
            NSSystemDefined, (0, 0), flags, 0, 0, None, 8, data1, -1)
        Quartz.CGEventPost(0, ev.CGEvent())


def _yam_window_pos():
    """Позиция (x, y) левого-верхнего угла окна Яндекс Музыки или None."""
    script = ('tell application "System Events" to tell process "Яндекс Музыка"\n'
              ' set p to position of front window\n'
              'end tell\n'
              'return ((item 1 of p) as text) & "," & ((item 2 of p) as text)')
    try:
        out = subprocess.run(["osascript", "-e", script],
                             capture_output=True, text=True, timeout=5).stdout.strip()
        x, y = (int(v) for v in out.split(","))
        return x, y
    except Exception:
        return None


def _click_play_button():
    """Навести курсор на первый результат поиска и сделать двойной клик."""
    pos = _yam_window_pos()
    if not pos:
        return
    import Quartz
    import time as _t
    pt = (pos[0] + PLAY_BTN_OFFSET[0], pos[1] + PLAY_BTN_OFFSET[1])
    Quartz.CGWarpMouseCursorPosition(pt)
    _t.sleep(0.2)
    for n in (1, 2):  # два клика подряд = двойной клик
        for et in (Quartz.kCGEventLeftMouseDown, Quartz.kCGEventLeftMouseUp):
            e = Quartz.CGEventCreateMouseEvent(None, et, pt, Quartz.kCGMouseButtonLeft)
            Quartz.CGEventSetIntegerValueField(e, Quartz.kCGMouseEventClickState, n)
            Quartz.CGEventPost(Quartz.kCGHIDEventTap, e)
            _t.sleep(0.04)


def _yandex_play_track(name):
    """Открыть поиск трека в Яндекс Музыке и через паузу нажать Play."""
    subprocess.run(["open", "yandexmusic://search?text=" + requests.utils.quote(name)])
    threading.Timer(SEARCH_LOAD_SEC, _click_play_button).start()


def _play_song(name):
    name = name.strip(" .,!?«»\"'")
    if not name:
        return "Какую песню включить, сэр?"
    _yandex_play_track(name)
    return f"Включаю {name}, сэр."


# --- Батарея ---

def _battery():
    try:
        out = subprocess.run(["pmset", "-g", "batt"], capture_output=True, text=True).stdout
        m = re.search(r"(\d+)%", out)
        if m:
            return f"Заряд батареи {m.group(1)} процентов, сэр."
    except Exception:
        pass
    return "Не удалось узнать заряд, сэр."


_MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня",
           "июля", "августа", "сентября", "октября", "ноября", "декабря"]

# Фразы-триггеры сцены "пришёл домой"
HOME_SCENE_TRIGGERS = ("папочка дома", "папа дома", "я дома", "хозяин дома")


# ============ Зарегистрированные команды (порядок = приоритет) ============

@command
def _cmd_home_scene(t):
    """Сцена «пришёл домой» — проверяем первой."""
    if any(p in t for p in HOME_SCENE_TRIGGERS):
        state.suppress_followup = True  # дальше музыка — не слушаем без имени
        subprocess.Popen(["open", "-a", "Trae"])
        _yandex_play_track("Bones HDMI")
        speak("Отлично, сэр. Ждал вашего прихода.")
        return ""  # уже озвучено — respond() не должен повторять
    return None


@command
def _cmd_volume_up(t):
    if "погромче" in t or "громче" in t:
        _osa("set volume output volume (output volume of (get volume settings) + 15)")
        return "Делаю громче, сэр."
    return None


@command
def _cmd_volume_down(t):
    if "потише" in t or "тише" in t:
        _osa("set volume output volume (output volume of (get volume settings) - 15)")
        return "Делаю тише, сэр."
    return None


@command
def _cmd_mute(t):
    if "выключи звук" in t or "без звука" in t or "заглуши" in t:
        _osa("set volume with output muted")
        return "Звук выключен."
    return None


@command
def _cmd_unmute(t):
    if "включи звук" in t or "верни звук" in t:
        _osa("set volume without output muted")
        return "Звук включён."
    return None


@command
def _cmd_volume_set(t):
    m = re.search(r"громкост\w*[^\d]*(\d+)", t)
    if m:
        vol = max(0, min(100, int(m.group(1))))
        _osa(f"set volume output volume {vol}")
        return f"Громкость {vol} процентов."
    return None


@command
def _cmd_lock(t):
    if "заблокир" in t or "блокиров" in t:
        subprocess.run(["/System/Library/CoreServices/Menu Extras/User.menu/"
                        "Contents/Resources/CGSession", "-suspend"])
        return "Блокирую экран, сэр."
    return None


@command
def _cmd_sleep(t):
    if "усни" in t or "режим сна" in t or "уйди в сон" in t:
        _osa('tell application "System Events" to sleep')
        return "Перехожу в спящий режим."
    return None


@command
def _cmd_time(t):
    if "который час" in t or "сколько времени" in t or "сколько время" in t:
        return "Сейчас " + geo_now().strftime("%H:%M") + " по Екатеринбургу."
    return None


@command
def _cmd_date(t):
    if "какое число" in t or "какая дата" in t or "какое сегодня число" in t:
        now = geo_now()
        return f"Сегодня {now.day} {_MONTHS[now.month - 1]}."
    return None


@command
def _cmd_weather(t):
    if "погод" in t:
        return _weather()
    return None


@command
def _cmd_timer(t):
    if "отмен" in t and "таймер" in t:
        return _cancel_timer()
    if "стоп таймер" in t or "выключи таймер" in t:
        return _cancel_timer()
    if "таймер" in t:
        return _set_timer(t)
    return None


@command
def _cmd_reminder(t):
    if "напомн" in t:
        result = _set_reminder(t)
        if result:
            return result
        return "Не понял, через сколько напомнить, сэр? Скажите: «напомни через 10 минут ...»"
    return None


@command
def _cmd_play_song(t):
    # конкретная песня: "включи песню X", "поставь трек X"
    m = re.search(r"(?:песн\w*|трек\w*|композиц\w*|song)\s+(.+)", t)
    if m and any(v in t for v in ("включи", "поставь", "сыграй", "воспроизвед", "найди")):
        return _play_song(m.group(1))
    return None


@command
def _cmd_pause(t):
    if "пауз" in t or "останови музык" in t or "стоп музык" in t:
        _media_key(NX_KEYTYPE_PLAY)  # play/pause — ставит на паузу играющий трек
        return "Пауза."
    return None


@command
def _cmd_next(t):
    if "следующ" in t or "переключи трек" in t or "дальше трек" in t:
        _media_key(NX_KEYTYPE_NEXT)
        return "Следующий трек."
    return None


@command
def _cmd_prev(t):
    if "предыдущ" in t:
        _media_key(NX_KEYTYPE_PREV)
        return "Предыдущий трек."
    return None


@command
def _cmd_play_music(t):
    if "поставь музык" in t or "включи музык" in t or "играй музык" in t:
        _media_key(NX_KEYTYPE_PLAY)
        return "Включаю музыку."
    return None


@command
def _cmd_screenshot(t):
    if "скриншот" in t or "снимок экран" in t:
        path = os.path.expanduser(
            "~/Desktop/jarvis_" + datetime.now().strftime("%H%M%S") + ".png")
        subprocess.run(["screencapture", path])
        return "Скриншот сохранён на рабочий стол."
    return None


@command
def _cmd_battery(t):
    if "батаре" in t or "заряд" in t:
        return _battery()
    return None


@command
def _cmd_news(t):
    """Новости: «какие последние новости», «что нового», «что произошло сегодня»."""
    if is_news_request(t):
        return _news()
    return None


@command
def _cmd_web_lookup(t):
    """Авто-поиск для актуальных данных: курсы, цены, результаты матчей и т.п."""
    if needs_web_lookup(t):
        # Не перехватываем обычный поиск — только если это запрос актуальных данных
        if "найди" in t or "найти" in t or "поиск" in t or "поищи" in t:
            return None  # обычный поиск обработает _cmd_search
        return smart_search(t)
    return None


@command
def _cmd_search(t):
    m = re.search(r"(?:найди|найти|загугли|погугли|поиск|поищи)\s+(.+)", t)
    if m:
        return _web_search(m.group(1))
    return None


@command
def _cmd_open_app(t):
    if any(w in t for w in OPEN_WORDS) and any(k in t for k in APPS):
        return _open_app(t)
    return None


# --- Управление окнами ---

def minimize_window(app=None):
    """Свернуть окно приложения (по умолчанию — активное)."""
    if app:
        script = f'tell application "System Events" to tell process "{app}" to set value of attribute "AXMinimized" of front window to true'
    else:
        script = 'tell application "System Events" to tell front process to set value of attribute "AXMinimized" of front window to true'
    _osa(script)
    return "Сворачиваю окно, сэр."


def set_window_bounds(app, x, y, w, h):
    """Задать позицию и размер окна приложения."""
    script = (f'tell application "System Events" to tell process "{app}"\n'
              f' set position of front window to {{{x}, {y}}}\n'
              f' set size of front window to {{{w}, {h}}}\n'
              f'end tell')
    _osa(script)
    return f"Окно {app} перемещено, сэр."


# --- Файловые операции ---

def list_dir(path="~"):
    """Список файлов в каталоге (для tool-calling)."""
    path = os.path.expanduser(path)
    if not os.path.isdir(path):
        return f"Каталог {path} не найден, сэр."
    entries = os.listdir(path)
    if not entries:
        return f"Каталог {path} пуст, сэр."
    return ", ".join(sorted(entries)[:30])


def read_file(path, max_chars=500):
    """Прочитать короткий текстовый файл (для tool-calling)."""
    path = os.path.expanduser(path)
    if not os.path.isfile(path):
        return f"Файл {path} не найден, сэр."
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            content = f.read(max_chars + 1)
        if len(content) > max_chars:
            return content[:max_chars] + "… (файл длиннее)"
        return content or "(файл пуст)"
    except Exception as e:
        return f"Не удалось прочитать: {e}"


def write_file(path, content):
    """Записать текст в файл (для tool-calling)."""
    path = os.path.expanduser(path)
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(content)
        return f"Сохранено в {path}, сэр."
    except Exception as e:
        return f"Не удалось записать: {e}"


@command
def _cmd_minimize(t):
    if "сверни окно" in t or "сверни все окна" in t or "минимизируй" in t:
        return minimize_window()
    return None


# --- Управление окнами ---

@command
def _cmd_close_window(t):
    """Закрыть окно: «закрой окно», «закрой сафари»."""
    if "закрой окно" in t or "закрыть окно" in t:
        _osa('tell application "System Events" to keystroke "w" using command down')
        return "Закрываю окно, сэр."
    # «закрой сафари», «закрой телеграм»
    if "закрой" in t or "закрыть" in t:
        for keyword, app in APPS.items():
            if keyword in t:
                _osa(f'tell application "{app}" to quit')
                return f"Закрываю {app}, сэр."
    return None


# --- Создание папки ---

@command
def _cmd_create_folder(t):
    """«создай папку X» / «создай папку X на рабочем столе»."""
    m = re.search(r"создай\s+(?:папку|директорию)\s+(.+)", t)
    if not m:
        return None
    name = m.group(1).strip(" ,.!?")
    # «на рабочем столе»
    if "рабоч" in t and "стол" in t:
        path = os.path.expanduser(f"~/Desktop/{name}")
    else:
        path = os.path.expanduser(f"~/{name}")
    try:
        os.makedirs(path, exist_ok=True)
        return f"Папка «{name}» создана, сэр."
    except Exception as e:
        return f"Не удалось создать папку: {e}"


# --- Создание заметки ---

@command
def _cmd_create_note(t):
    """«создай заметку ...» — открыть Notes и создать новую заметку."""
    m = re.search(r"создай\s+заметку\s*(.*)", t)
    if not m:
        return None
    text = m.group(1).strip(" ,.!?")
    # Открываем Notes и создаём заметку через AppleScript
    if text:
        script = (f'tell application "Notes"\n'
                  f'tell account "iCloud"\n'
                  f'make new note with data "{text}"\n'
                  f'end tell\n'
                  f'end tell')
    else:
        script = 'tell application "Notes" to show note 1'
    _osa('tell application "Notes" to activate')
    _osa(script)
    return f"Заметка создана, сэр." if text else "Открываю заметки, сэр."


# --- Открытие файла ---

@command
def _cmd_open_file(t):
    """«открой файл X» — открыть файл через open."""
    m = re.search(r"открой\s+файл\s+(.+)", t)
    if not m:
        return None
    path = m.group(1).strip(" ,.!?")
    path = os.path.expanduser(path)
    if os.path.exists(path):
        subprocess.run(["open", path])
        return f"Открываю файл, сэр."
    # Попробуем найти в Desktop
    desktop = os.path.expanduser("~/Desktop")
    for f in os.listdir(desktop):
        if path.lower() in f.lower():
            subprocess.run(["open", os.path.join(desktop, f)])
            return f"Открываю {f}, сэр."
    return f"Файл не найден, сэр."


# --- Запоминание / память ---

@command
def _cmd_remember(t):
    """«запомни ...» — сохранить факт в долговременную память."""
    m = re.search(r"запомни\s+(.+)", t)
    if not m:
        return None
    fact = m.group(1).strip(" ,.!?")
    return memory_store.add_fact(fact)


@command
def _cmd_add_project(t):
    """«сохрани проект X» / «новый проект X»."""
    m = re.search(r"(?:сохрани|новый|создай)\s+проект\s+(.+)", t)
    if not m:
        return None
    name = m.group(1).strip(" ,.!?")
    return memory_store.add_project(name)


@command
def _cmd_add_task(t):
    """«добавь задачу X» / «новая задача X»."""
    m = re.search(r"(?:добавь|новая|создай)\s+задач\w*\s+(.+)", t)
    if not m:
        return None
    text = m.group(1).strip(" ,.!?")
    return memory_store.add_task(text)


@command
def _cmd_add_goal(t):
    """«добавь цель X» / «новая цель X»."""
    m = re.search(r"(?:добавь|новая|создай)\s+цель\s+(.+)", t)
    if not m:
        return None
    text = m.group(1).strip(" ,.!?")
    return memory_store.add_goal(text)


@command
def _cmd_list_projects(t):
    """«покажи проекты» / «мои проекты»."""
    if "проект" in t and ("покажи" in t or "мои" in t or "список" in t or "какие" in t):
        return memory_store.list_projects()
    return None


@command
def _cmd_list_tasks(t):
    """«покажи задачи» / «мои задачи» / «что нужно сделать»."""
    if ("задач" in t or "что нужно сделать" in t) and \
       ("покажи" in t or "мои" in t or "список" in t or "какие" in t or "надо" in t or "нужно" in t):
        return memory_store.list_tasks()
    return None


@command
def _cmd_list_goals(t):
    """«покажи цели» / «мои цели»."""
    if "цел" in t and ("покажи" in t or "мои" in t or "список" in t or "какие" in t):
        return memory_store.list_goals()
    return None


@command
def _cmd_complete_task(t):
    """«задача выполнена X» / «выполнил задачу X» / «завершил задачу X»."""
    m = re.search(r"(?:задача\s+выполнена|выполнил\s+задачу|завершил\s+задачу|закрыл\s+задачу)\s+(.+)", t)
    if not m:
        return None
    return memory_store.complete_task(m.group(1).strip(" ,.!?"))


@command
def _cmd_forget(t):
    """«забудь X» — удалить факт из памяти."""
    m = re.search(r"забудь\s+(.+)", t)
    if not m:
        return None
    return memory_store.remove_fact(m.group(1).strip(" ,.!?"))


# --- Календарь ---

@command
def _cmd_calendar(t):
    """«что в календаре» / «расписание» / «события сегодня»."""
    if "календар" in t or "расписан" in t or "события" in t:
        if "сегодня" in t or not ("завтра" in t or "ближайш" in t or "следующ" in t):
            return calendar_mail.get_today_events()
        if "ближайш" in t or "следующ" in t:
            return calendar_mail.get_upcoming_events()
        return calendar_mail.get_today_events()
    return None


@command
def _cmd_create_event(t):
    """«добавь встречу завтра в 15:00» / «создай событие ... сегодня в 14:00»."""
    m = re.search(r"(?:добавь|создай|поставь)\s+(?:встречу|событие|встреч|мероприятие)\s+(.+)", t)
    if not m:
        return None
    rest = m.group(1)
    # Парсим дату и время
    date_str, time_str = calendar_mail.parse_relative_date(rest)
    if not date_str:
        return "Не понял дату, сэр. Скажите: «добавь встречу завтра в 15:00»."
    # Название — всё кроме слов даты/времени
    title = rest
    for w in ("сегодня", "завтра", "послезавтра", "в ", "часов", "минут"):
        title = title.replace(w, " ")
    title = re.sub(r"\d{1,2}[:\s]*\d{0,2}", "", title).strip(" ,.!?")
    if not title:
        title = "Встреча"
    return calendar_mail.create_event(title, date_str, time_str)


# --- Почта ---

@command
def _cmd_mail(t):
    """«почта» / «непрочитанные письма» / «сколько писем»."""
    if "почт" in t or "письм" in t:
        if "непрочит" in t or "сколько" in t:
            return calendar_mail.get_unread_mail_count()
        return calendar_mail.get_recent_mail()
    return None


# --- YouTube пересказ ---

@command
def _cmd_youtube_summary(t):
    """«перескажи видео» / «что в видео» — краткий пересказ YouTube."""
    if "перескажи" in t or "о чём видео" in t or "что в видео" in t or "содержание видео" in t:
        url = screen.get_context().get("url", "")
        if url and youtube.is_youtube_url(url):
            return youtube.summarize_video(url)
        return "Откройте видео в браузере и спросите снова, сэр."
    return None


# --- Браузер: сбор данных ---

@command
def _cmd_collect_data(t):
    """«найди 20 монтажеров» / «собери контакты» / «найди контакты»."""
    m = re.search(r"(?:найди|собери|ищи)\s+(.+)", t)
    if m and ("контакт" in t or "монтаж" in t or "дизайн" in t or
              "программист" in t or "разработчик" in t or "специалист" in t):
        query = m.group(1).strip(" ,.!?")
        return browser_agent.collect_data(query)
    return None
