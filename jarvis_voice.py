import whisper
import subprocess
import tempfile
import sounddevice as sd
import scipy.io.wavfile as wav
import requests
import os
import queue
import numpy as np
import re
import threading
from datetime import datetime

# "medium" заметно точнее для русского (small плохо слышал команды и имя).
model = whisper.load_model("medium")


FS = 16000  # частота дискретизации (родная для Whisper)
DEBUG = True  # печатать, что услышал Whisper и уровень микрофона (для отладки)

# Варианты, как Whisper может расслышать "Джарвис"
WAKE_WORDS = (
    "джарвис", "джарвес", "джаравис", "джарвиз", "джарвэс", "джарвос",
    "жарвис", "чарвис", "дарвис", "ярвис", "джервис", "джарви", "jarvis",
)

# Гибкое распознавание имени: дж/ж/ч + (а/е/о) + р + в/б + гласная + (с/з/ц/ш)
_WAKE_RE = re.compile(r"(дж|ж|ч)[аеоэ]?р[вб][иеыэа]?[сзцш]?")


def has_wake(text):
    low = text.lower()
    return any(w in low for w in WAKE_WORDS) or bool(_WAKE_RE.search(low))


def _rms(block):
    """Громкость блока (RMS)."""
    x = block.astype(np.float32)
    return float(np.sqrt(np.mean(x * x))) if x.size else 0.0


def listen_utterance(max_seconds=12, silence_sec=0.9):
    """Слушает микрофон, пишет одну фразу: ждёт начала речи и останавливается
    после паузы. Возвращает путь к wav или None, если ничего не сказали."""
    block_dur = 0.1
    blocksize = int(FS * block_dur)
    q = queue.Queue()

    def cb(indata, frames, time_info, status):
        q.put(indata.copy())

    frames = []
    started = False
    silent = 0
    silence_limit = int(silence_sec / block_dur)
    max_blocks = int(max_seconds / block_dur)

    preroll = []          # последние блоки ДО начала речи (чтобы не терять "Дж...")
    preroll_max = 4       # ~0.4 сек

    with sd.InputStream(samplerate=FS, channels=1, dtype="int16",
                        blocksize=blocksize, callback=cb):
        # калибровка фонового шума (~0.8 сек): медиана устойчива к случайным всплескам
        levels = sorted(_rms(q.get()) for _ in range(8))
        ambient = levels[len(levels) // 2]
        threshold = min(1500.0, max(300.0, ambient * 2.0))
        if DEBUG:
            print(f"[mic] фон={ambient:.0f}, порог={threshold:.0f}")

        count = 0
        while count < max_blocks:
            block = q.get()
            count += 1
            level = _rms(block)
            if level > threshold:
                if not started:
                    frames.extend(preroll)  # добавляем начало слова из пред-буфера
                started = True
                silent = 0
                frames.append(block)
            elif started:
                frames.append(block)
                silent += 1
                if silent >= silence_limit:
                    break
            else:
                preroll.append(block)
                if len(preroll) > preroll_max:
                    preroll.pop(0)

    # игнорируем слишком короткие срабатывания (щелчки, стуки)
    if len(frames) < 4:
        return None
    audio = np.concatenate(frames, axis=0)
    file = tempfile.mktemp(suffix=".wav")
    wav.write(file, FS, audio)
    return file


# Подсказка смещает распознавание к нужным словам (имя + частые команды)
_HINT = ("Джарвис, открой Сафари, открой браузер, открой Телеграм, включи музыку, "
         "поставь таймер, какая погода, заблокируй экран, сделай скриншот, выполни команду.")


def transcribe(file):
    result = model.transcribe(
        file,
        language="ru",         # фиксируем русский — убирает ошибки автоопределения
        fp16=False,            # на CPU/MPS без fp16 стабильнее
        temperature=0.0,       # детерминированное, более точное распознавание
        initial_prompt=_HINT,  # биас на имя "Джарвис" и команды
    )
    return result["text"].strip()


SYSTEM_PROMPT = (
    "Ты — Джарвис (J.A.R.V.I.S.), персональный ассистент как из фильмов про Железного человека. "
    "Ты управляешь компьютером пользователя и помогаешь ему. К пользователю обращайся ТОЛЬКО «сэр». "
    "Характер: спокойный, вежливый, чуть ироничный британский дворецкий, предельно компетентный. "
    "Отвечай на русском кратко — 1-2 предложения, без markdown, списков и эмодзи (ответ озвучивается вслух). "
    "ЗАПРЕЩЕНО говорить, что у тебя нет доступа, прав или возможностей управлять устройством — "
    "ты ЧАСТЬ этого компьютера. Если что-то не можешь сделать прямо сейчас, коротко скажи, что выполнишь, "
    "или уточни деталь. Никогда не упоминай, что ты ИИ или языковая модель."
)


LLM_MODEL = "qwen3.5:9b"  # умнее, чем 4b; think=False держит скорость ~2 сек


def _llm(prompt, system, num_predict=150, temperature=0.5):
    r = requests.post(
        "http://localhost:11434/api/generate",
        json={
            "model": LLM_MODEL,
            "system": system,
            "prompt": prompt,
            "stream": False,
            "think": False,            # КЛЮЧЕВОЕ: без "размышлений" (иначе ~30-40 сек)
            "options": {"num_predict": num_predict, "temperature": temperature},
        },
    )
    answer = r.json().get("response", "").strip()
    if "</think>" in answer:  # на случай "think"-моделей
        answer = answer.split("</think>", 1)[1].strip()
    return answer


def ask_jarvis(text):
    return _llm(text, SYSTEM_PROMPT)


_HERE = os.path.dirname(os.path.abspath(__file__))
PIPER_MODEL = os.path.join(_HERE, "ru_RU-dmitri-medium.onnx")


def speak(text):
    # Озвучка русским голосом Piper (ru_RU-dmitri-medium); fallback на say.
    try:
        wav_path = tempfile.mktemp(suffix=".wav")
        subprocess.run(
            ["python3", "-m", "piper", "-m", PIPER_MODEL, "-f", wav_path],
            input=text.encode("utf-8"),
            check=True,
        )
        subprocess.call(["afplay", wav_path])
        os.remove(wav_path)
    except Exception as e:
        print("Piper недоступен, использую say:", e)
        subprocess.call(["say", text])


# 🔥 УПРАВЛЕНИЕ MAC — открытие приложений
# Ключ (что слышим) -> имя приложения в macOS (open -a)
APPS = {
    "сафари": "Safari",
    "safari": "Safari",
    "браузер": "Safari",
    "браузор": "Safari",
    "телеграм": "Telegram",
    "telegram": "Telegram",
    "хром": "Google Chrome",
    "chrome": "Google Chrome",
    "вс код": "Visual Studio Code",
    "vs code": "Visual Studio Code",
    "vscode": "Visual Studio Code",
    "вискод": "Visual Studio Code",
    "файндер": "Finder",
    "finder": "Finder",
    "проводник": "Finder",
    "заметки": "Notes",
    "notes": "Notes",
    "почта": "Mail",
    "калькулятор": "Calculator",
    "музыка": "Music",
    "spotify": "Spotify",
    "спотифай": "Spotify",
    "терминал": "Terminal",
    "настройки": "System Settings",
}

# Слова-триггеры открытия (учитываем разные формы; подстрока ловит "откройте", "открой", "запусти")
OPEN_WORDS = ("откр", "запусти", "запуск", "включи", "open", "запус")


def _osa(script):
    """Выполнить AppleScript."""
    subprocess.run(["osascript", "-e", script],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _open_app(t):
    for keyword, app in APPS.items():
        if keyword in t:
            subprocess.run(["open", "-a", app])
            return f"Открываю {app}, сэр."
    return None


def _weather():
    try:
        r = requests.get("https://wttr.in/?format=%t,+%C&lang=ru", timeout=8)
        if r.ok and r.text and "Unknown" not in r.text:
            return "Сейчас за окном " + r.text.strip()
    except Exception:
        pass
    return "Не удалось получить погоду, сэр."


def _set_timer(t):
    m = re.search(r"(\d+)", t)
    if not m:
        return "На сколько минут поставить таймер, сэр?"
    minutes = int(m.group(1))
    threading.Timer(
        minutes * 60,
        lambda: speak(f"Сэр, таймер на {minutes} минут завершён."),
    ).start()
    return f"Таймер на {minutes} минут установлен, сэр."


def _web_search(query):
    query = query.strip(" ,.!?")
    if not query:
        return "Что найти, сэр?"
    subprocess.run(["open", "https://www.google.com/search?q=" + requests.utils.quote(query)])
    return f"Ищу: {query}"


def _play_song(name):
    name = name.strip(" .,!?«»\"'")
    if not name:
        return "Какую песню включить, сэр?"
    subprocess.run(["open", "https://music.youtube.com/search?q=" + requests.utils.quote(name)])
    return f"Ищу песню {name}, сэр."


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


def handle_command(text):
    t = text.lower()

    # --- Громкость ---
    if "погромче" in t or "громче" in t:
        _osa("set volume output volume (output volume of (get volume settings) + 15)")
        return "Делаю громче, сэр."
    if "потише" in t or "тише" in t:
        _osa("set volume output volume (output volume of (get volume settings) - 15)")
        return "Делаю тише, сэр."
    if "выключи звук" in t or "без звука" in t or "заглуши" in t:
        _osa("set volume with output muted")
        return "Звук выключен."
    if "включи звук" in t or "верни звук" in t:
        _osa("set volume without output muted")
        return "Звук включён."
    m = re.search(r"громкост\w*[^\d]*(\d+)", t)
    if m:
        vol = max(0, min(100, int(m.group(1))))
        _osa(f"set volume output volume {vol}")
        return f"Громкость {vol} процентов."

    # --- Блокировка / сон ---
    if "заблокир" in t or "блокиров" in t:
        subprocess.run(["/System/Library/CoreServices/Menu Extras/User.menu/"
                        "Contents/Resources/CGSession", "-suspend"])
        return "Блокирую экран, сэр."
    if "усни" in t or "режим сна" in t or "уйди в сон" in t:
        _osa('tell application "System Events" to sleep')
        return "Перехожу в спящий режим."

    # --- Время / дата ---
    if "который час" in t or "сколько времени" in t or "сколько время" in t:
        return "Сейчас " + datetime.now().strftime("%H:%M")
    if "какое число" in t or "какая дата" in t or "какое сегодня число" in t:
        now = datetime.now()
        return f"Сегодня {now.day} {_MONTHS[now.month - 1]}."

    # --- Погода ---
    if "погод" in t:
        return _weather()

    # --- Таймер ---
    if "таймер" in t:
        return _set_timer(t)

    # --- Музыка ---
    # конкретная песня: "включи песню X", "поставь трек X"
    m = re.search(r"(?:песн\w*|трек\w*|композиц\w*|song)\s+(.+)", t)
    if m and any(v in t for v in ("включи", "поставь", "сыграй", "воспроизвед", "найди")):
        return _play_song(m.group(1))
    if "пауз" in t or "останови музык" in t or "стоп музык" in t:
        _osa('tell application "Music" to pause')
        return "Пауза."
    if "следующ" in t or "переключи трек" in t or "дальше трек" in t:
        _osa('tell application "Music" to next track')
        return "Следующий трек."
    if "предыдущ" in t:
        _osa('tell application "Music" to previous track')
        return "Предыдущий трек."
    if "поставь музык" in t or "включи музык" in t or "играй музык" in t:
        _osa('tell application "Music" to play')
        return "Включаю музыку."

    # --- Скриншот ---
    if "скриншот" in t or "снимок экран" in t:
        path = os.path.expanduser(
            "~/Desktop/jarvis_" + datetime.now().strftime("%H%M%S") + ".png")
        subprocess.run(["screencapture", path])
        return "Скриншот сохранён на рабочий стол."

    # --- Батарея ---
    if "батаре" in t or "заряд" in t:
        return _battery()

    # --- Поиск в интернете ---
    m = re.search(r"(?:найди|найти|загугли|погугли|поиск|поищи)\s+(.+)", t)
    if m:
        return _web_search(m.group(1))

    # --- Открытие приложений ---
    if any(w in t for w in OPEN_WORDS) and any(k in t for k in APPS):
        return _open_app(t)

    return None


_JUNK_LEAD = {"с", "а", "и", "но", "же", "ну", "э", "эй", "о", "вис", "виз"}


def strip_wake_word(text):
    """Убирает имя 'Джарвис' из фразы, возвращает оставшуюся команду."""
    low = text.lower()
    for w in WAKE_WORDS:
        low = low.replace(w, " ")
    low = _WAKE_RE.sub(" ", low)  # убираем и нечёткие варианты
    low = low.strip(" ,.!?-—:")
    # Whisper часто дробит "Джарвис" на куски — убираем мусорные коротыши в начале
    words = low.split()
    while words and (len(words[0]) <= 1 or words[0] in _JUNK_LEAD):
        words.pop(0)
    return " ".join(words).strip(" ,.!?-—:")


# ============ АГЕНТ: ИИ сам выполняет действия на Mac ============
AGENT_TRIGGERS = ("выполни", "сделай на компьютере", "запусти команду",
                  "выполнить команду", "сам сделай")

# Команды, которые НИКОГДА не выполняем без вопросов
DANGEROUS = ("rm -rf", "rm -r", "sudo", "mkfs", "diskutil erase", "dd if=",
             ":(){", "> /dev/", "shutdown", "reboot", "killall", "chmod -r 000",
             "mv / ", "format ", "fork", "> /dev/sda", "eval")

AGENT_SYSTEM = (
    "Ты — помощник на macOS с оболочкой zsh. Тебе дают задачу на русском. "
    "Верни РОВНО ОДНУ команду shell, которая её решает. "
    "Только команду: без пояснений, без markdown, без обратных кавычек, одной строкой."
)

CONFIRM_WORDS = ("да", "выполняй", "выполни", "подтвержд", "давай", "ага",
                 "конечно", "разрешаю", "ок", "окей")


def run_agent(task):
    cmd = _llm(task, AGENT_SYSTEM, num_predict=120, temperature=0.0)
    cmd = cmd.strip().strip("`").strip()
    cmd = cmd.splitlines()[0].strip() if cmd else ""
    if not cmd:
        speak("Не смог придумать команду, сэр.")
        return

    if any(d in cmd.lower() for d in DANGEROUS):
        print("ОТКЛОНЕНО (опасно):", cmd)
        speak("Эта команда выглядит опасной, я её не выполню, сэр.")
        return

    print("Предлагаю команду:", cmd)
    speak("Собираюсь выполнить команду. Подтвердите?")
    confirm = listen_utterance(max_seconds=6)
    ctext = transcribe(confirm).lower() if confirm else ""
    if not any(w in ctext for w in CONFIRM_WORDS):
        speak("Отменено, сэр.")
        return

    try:
        out = subprocess.run(cmd, shell=True, capture_output=True,
                             text=True, timeout=30)
        result = (out.stdout or out.stderr).strip()
        print("Результат:", result or "(пусто)")
        speak("Готово, сэр." if not result else "Готово. " + result[:200])
    except Exception as e:
        print("Ошибка агента:", e)
        speak("Не удалось выполнить, сэр.")


# ============ Обработка одной реплики ============
def respond(command):
    print("Ты:", command)
    result = handle_command(command)
    if result is not None:
        print("Jarvis:", result)
        speak(result)
        return
    if any(tr in command.lower() for tr in AGENT_TRIGGERS):
        run_agent(command)
        return
    answer = ask_jarvis(command)
    print("Jarvis:", answer)
    speak(answer)


# Слова завершения разговора (выход из непрерывного диалога)
STOP_WORDS = ("спасибо", "хватит", "достаточно", "отбой", "свободен", "это всё")


print("🟢 Джарвис активен. Скажи «Джарвис ...», чтобы дать команду. (Ctrl+C — выход)")
speak("Джарвис к вашим услугам, сэр.")

while True:
    audio_file = listen_utterance()
    if not audio_file:
        continue

    text = transcribe(audio_file).strip()
    if text and DEBUG:
        print(f"[слышу] {text!r}")
    if not text or not has_wake(text):
        continue  # реагируем только на имя

    command = strip_wake_word(text)
    if not command:
        speak("Да, сэр?")
    else:
        respond(command)

    # 🗣️ НЕПРЕРЫВНЫЙ ДИАЛОГ: дальше слушаем без слова-активации
    while True:
        followup = listen_utterance(max_seconds=8)  # тишина 8 сек -> конец диалога
        if not followup:
            break
        ftext = transcribe(followup).strip()
        if ftext and DEBUG:
            print(f"[слышу] {ftext!r}")
        if not ftext:
            break
        flow = ftext.lower()
        if any(s in flow for s in STOP_WORDS):
            speak("Всегда к вашим услугам, сэр.")
            break
        if has_wake(flow):  # снова назвали имя — просто убираем
            ftext = strip_wake_word(ftext)
        if ftext:
            respond(ftext)
