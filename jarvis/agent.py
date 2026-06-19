"""Агент: ИИ сам формирует и (после подтверждения голосом) выполняет
shell-команду на Mac."""
import logging
import shlex
import subprocess

from .llm import generate
from .stt import listen_utterance, transcribe
from .tts import speak

log = logging.getLogger("jarvis.agent")

AGENT_TRIGGERS = (
    "выполни", "сделай на компьютере", "запусти команду",
    "выполнить команду", "сам сделай",
)

CONFIRM_WORDS = (
    "да", "выполняй", "выполни", "подтвержд", "давай", "ага",
    "конечно", "разрешаю", "ок", "окей",
)

AGENT_SYSTEM = (
    "Ты — помощник на macOS с оболочкой zsh. Тебе дают задачу на русском. "
    "Верни РОВНО ОДНУ команду shell, которая её решает. "
    "Только команду: без пояснений, без markdown, без обратных кавычек, одной строкой."
)

# Команды, которые НИКОГДА не выполняем без вопросов (подстроки — для грубого отсева).
_DANGEROUS_SUBSTR = (
    "rm -rf", "rm -r", "sudo", "mkfs", "diskutil erase", "dd if=",
    ":(){", "> /dev/", "shutdown", "reboot", "killall", "chmod -r 000",
    "mv / ", "format ", "fork", "> /dev/sda", "eval",
)

# Разрешённые бинарники для агента (whitelist). Команды вне списка требуют
# подтверждения голосом — но опасные блокируются сразу.
# Пустой список = всё разрешено (поведение как раньше, только с подтверждением).
ALLOWED_BINARIES = set()


def is_dangerous(cmd):
    """Грубая проверка подстроками + парсинг через shlex."""
    low = cmd.lower()
    if any(d in low for d in _DANGEROUS_SUBSTR):
        return True
    # Парсим команду: если опасный флаг/путь в первом токене — блокируем.
    try:
        tokens = shlex.split(cmd)
    except ValueError:
        return False  # не парсится — пусть подтверждает голосом
    if not tokens:
        return False
    binary = tokens[0]
    # rm без -rf ещё допустим, но rm с рекурсивными флагами — опасно
    if binary == "rm" and any(tok in tokens for tok in ("-r", "-rf", "-fr", "--recursive")):
        return True
    if binary in ("shutdown", "reboot", "halt", "mkfs", "dd", "diskutil", "sudo"):
        return True
    return False


def run_agent(task):
    """ИИ формирует shell-команду; после голосового подтверждения выполняет."""
    cmd = generate(task, AGENT_SYSTEM, num_predict=120, temperature=0.0)
    cmd = cmd.strip().strip("`").strip()
    cmd = cmd.splitlines()[0].strip() if cmd else ""
    if not cmd:
        speak("Не смог придумать команду, сэр.")
        return

    if is_dangerous(cmd):
        log.warning("ОТКЛОНЕНО (опасно): %s", cmd)
        speak("Эта команда выглядит опасной, я её не выполню, сэр.")
        return

    log.info("Предлагаю команду: %s", cmd)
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
        log.info("Результат: %s", result or "(пусто)")
        speak("Готово, сэр." if not result else "Готово. " + result[:200])
    except Exception as e:
        log.error("Ошибка агента: %s", e)
        speak("Не удалось выполнить, сэр.")
