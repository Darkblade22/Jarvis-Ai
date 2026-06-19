"""Распознавание речи (STT) и прослушивание микрофона."""
import logging
import os
import queue
import re
import tempfile

import numpy as np
import sounddevice as sd

from .config import (
    DEBUG, FS, MAX_UTTERANCE_SEC, SILENCE_SEC,
    STT_HINT, WAKE_WORDS, WHISPER_BEAM_SIZE, WHISPER_COMPUTE,
    WHISPER_CPU_THREADS, WHISPER_DEVICE, WHISPER_LANG, WHISPER_MODEL,
)

log = logging.getLogger("jarvis.stt")

_models = {}  # кэш моделей по размеру: {"medium": WhisperModel, "tiny": ...}


def _get_model(size=WHISPER_MODEL):
    """Загрузить модель Whisper один раз (лениво). Кэшируется по размеру."""
    m = _models.get(size)
    if m is None:
        from faster_whisper import WhisperModel
        log.info("Загружаю уши (Whisper %s)...", size)
        m = WhisperModel(
            size, device=WHISPER_DEVICE,
            compute_type=WHISPER_COMPUTE, cpu_threads=WHISPER_CPU_THREADS,
        )
        _models[size] = m
        log.info("Уши готовы (%s).", size)
    return m


# Гибкое распознавание имени: целое слово вида "(дж/ж/ч/д) + а/е/о + рв/рб +
# гласная + с/з/ц/ш". Гласная и шипящая на конце ОБЯЗАТЕЛЬНЫ + границы слова —
# иначе ловит обычные слова ("черви", "жребий") и срабатывает на текст песни.
_WAKE_RE = re.compile(r"\b(дж|ж|ч|д)?[аео]?р[вб][иеыэ][сзцш]\b")


def has_wake(text):
    """Содержит ли фраза слово-активацию «Джарвис» (включая нечёткие варианты)."""
    low = text.lower()
    return any(w in low for w in WAKE_WORDS) or bool(_WAKE_RE.search(low))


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


def _rms(block):
    """Громкость блока (RMS)."""
    x = block.astype(np.float32)
    return float(np.sqrt(np.mean(x * x))) if x.size else 0.0


def listen_utterance(max_seconds=MAX_UTTERANCE_SEC, silence_sec=SILENCE_SEC):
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
        # калибровка фонового шума (~0.8 сек): медиана устойчива к всплескам
        levels = sorted(_rms(q.get()) for _ in range(8))
        ambient = levels[len(levels) // 2]
        threshold = min(1500.0, max(300.0, ambient * 2.0))
        if DEBUG:
            log.debug("[mic] фон=%.0f, порог=%.0f", ambient, threshold)

        count = 0
        while count < max_blocks:
            block = q.get()
            count += 1
            level = _rms(block)
            if level > threshold:
                if not started:
                    frames.extend(preroll)  # начало слова из пред-буфера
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
    fd, file = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    import scipy.io.wavfile as wav
    wav.write(file, FS, audio)
    return file


def transcribe(file, model_size=WHISPER_MODEL):
    """Распознаёт wav-файл, возвращает текст.

    model_size — размер модели Whisper. По умолчанию основная (medium).
    Для быстрой проверки wake-word можно передать «tiny»/«small».
    """
    segments, _ = _get_model(model_size).transcribe(
        file,
        language=WHISPER_LANG,                  # фиксируем русский
        temperature=0.0,                        # детерминированное распознавание
        initial_prompt=STT_HINT,                # биас на имя и команды
        beam_size=WHISPER_BEAM_SIZE,            # greedy: быстрее всего
        condition_on_previous_text=False,       # каждая фраза независима
    )
    return "".join(s.text for s in segments).strip()


def cleanup(path):
    """Удалить временный wav."""
    try:
        if path and os.path.exists(path):
            os.remove(path)
    except OSError:
        pass
