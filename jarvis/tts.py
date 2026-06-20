"""Синтез речи (TTS): саундборд -> XTTS -> Piper -> системный say.

speak() — синхронный (синтез + проигрывание), но прерываемый: stop_speaking()
мгновенно убивает текущее проигрывание. speak_async() запускает озвучку в потоке.

XTTS настроен на более естественный голос: умеренная температура, скорость
чуть выше нормы, удаление длинных пауз.

Кэш: часто повторяющиеся фразы (приветствия, подтверждения) синтезируются
один раз и переиспользуются — экономит 3-5 сек на каждом повторе.
"""
import hashlib
import logging
import os
import subprocess
import tempfile
import threading

from .config import (
    HERE, PACK_DIR, PIPER_MODEL, SOUNDBOARD, XTTS_REFS,
    TTS_TRIM_SILENCE, TTS_USE_SAY_ONLY, TTS_SAY_VOICE, TTS_SAY_RATE,
    XTTS_TEMPERATURE, XTTS_LENGTH_PENALTY, XTTS_SPEED,
)

log = logging.getLogger("jarvis.tts")

# XTTS — клонирование голоса JARVIS для произвольного текста.
os.environ.setdefault("COQUI_TOS_AGREED", "1")
_xtts = None

# Текущий процесс afplay — чтобы можно было прервать речь.
_playing_proc = None
_playing_lock = threading.Lock()

# Кэш синтезированных wav-файлов: хеш текста -> путь к wav.
# Хранится в каталоге проекта, переживает перезапуск.
_TTS_CACHE_DIR = os.path.join(HERE, ".tts_cache")
_tts_cache = {}
_cache_lock = threading.Lock()


def _cache_key(text):
    """Хеш текста для ключа кэша."""
    return hashlib.md5(text.encode("utf-8")).hexdigest()


def _load_cache_index():
    """Загрузить индекс кэша с диска."""
    global _tts_cache
    try:
        os.makedirs(_TTS_CACHE_DIR, exist_ok=True)
        for f in os.listdir(_TTS_CACHE_DIR):
            if f.endswith(".wav"):
                # Восстанавливаем по имени файла (хеш)
                _tts_cache[f[:-4]] = os.path.join(_TTS_CACHE_DIR, f)
    except Exception:
        pass


_load_cache_index()


def _get_cached(text):
    """Получить путь к кэшированному wav или None."""
    key = _cache_key(text)
    with _cache_lock:
        path = _tts_cache.get(key)
        if path and os.path.exists(path):
            return path
    return None


def _put_cache(text, wav_path):
    """Сохранить wav в кэш."""
    key = _cache_key(text)
    cached_path = os.path.join(_TTS_CACHE_DIR, key + ".wav")
    try:
        os.makedirs(_TTS_CACHE_DIR, exist_ok=True)
        import shutil
        shutil.copy2(wav_path, cached_path)
        with _cache_lock:
            _tts_cache[key] = cached_path
    except Exception as e:
        log.debug("Кэш TTS не сохранён: %s", e)


def load_xtts():
    """Загрузить модель XTTS один раз при старте.

    Пропускается если TTS_USE_SAY_ONLY=True — экономит ~16 сек при запуске.
    """
    global _xtts
    if TTS_USE_SAY_ONLY:
        log.info("TTS: режим «только say» — XTTS не загружается")
        return
    try:
        from TTS.api import TTS
        _xtts = TTS("tts_models/multilingual/multi-dataset/xtts_v2").to("cpu")
        log.info("🎙 XTTS (голос JARVIS) загружен")
        _pregenerate_common()
    except Exception as e:
        log.warning("XTTS недоступен, останется Piper: %s", e)
        _xtts = None


# Частые фразы — предгенерируются при старте, чтобы звучать мгновенно.
_PREGENERATE_PHRASES = [
    "Да, сэр?",
    "Готово, сэр.",
    "Всегда к вашим услугам, сэр.",
    "Одну минуту, сэр.",
    "Как пожелаете, сэр.",
    "Слушаю вас, сэр.",
    "Понял, сэр.",
    "Хорошо, сэр.",
    "Принято, сэр.",
    "Разумеется, сэр.",
]


def _pregenerate_common():
    """Предсинтезировать частые фразы в кэш при старте.

    Запускается в фоновом потоке — не блокирует запуск.
    """
    if _xtts is None:
        return

    def _gen():
        for phrase in _PREGENERATE_PHRASES:
            if _get_cached(phrase) is None:
                try:
                    wav_path = _new_wav()
                    _xtts.tts_to_file(
                        text=phrase, speaker_wav=XTTS_REFS, language="ru",
                        file_path=wav_path,
                        temperature=XTTS_TEMPERATURE,
                        length_penalty=XTTS_LENGTH_PENALTY,
                        speed=XTTS_SPEED,
                    )
                    _put_cache(phrase, wav_path)
                    os.remove(wav_path)
                    log.debug("Предгенерация: %s", phrase)
                except Exception as e:
                    log.debug("Предгенерация не удалась для %r: %s", phrase, e)
        log.info("Предгенерация фраз завершена (%d)", len(_PREGENERATE_PHRASES))

    t = threading.Thread(target=_gen, daemon=True)
    t.start()


def stop_speaking():
    """Мгновенно прервать текущее проигрывание речи."""
    global _playing_proc
    with _playing_lock:
        proc = _playing_proc
        _playing_proc = None
    if proc and proc.poll() is None:
        try:
            proc.kill()
            proc.wait(timeout=1)
        except Exception:
            pass


def _play(path):
    """Проиграть wav через afplay (блокирует, но прерываем через stop_speaking)."""
    global _playing_proc
    with _playing_lock:
        _playing_proc = subprocess.Popen(["afplay", path])
    try:
        _playing_proc.wait()
    except KeyboardInterrupt:
        stop_speaking()
        raise
    finally:
        with _playing_lock:
            _playing_proc = None


def _play_clip(fname):
    """Проиграть готовый клип из пака. True, если файл найден и проигран."""
    path = os.path.join(PACK_DIR, fname)
    if os.path.exists(path):
        _play(path)
        return True
    return False


def _new_wav():
    """Безопасный временный wav (вместо устаревшего tempfile.mktemp)."""
    fd, path = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    return path


def _piper_speak(text):
    wav_path = _new_wav()
    try:
        subprocess.run(
            ["python3", "-m", "piper", "-m", PIPER_MODEL, "-f", wav_path],
            input=text.encode("utf-8"),
            check=True,
        )
        _play(wav_path)
    finally:
        try:
            os.remove(wav_path)
        except OSError:
            pass


def _xtts_speak(text):
    """Синтез через XTTS с настроенными параметрами естественности.

    Использует кэш: если фраза уже синтезировалась — берёт готовый wav.
    """
    # Проверяем кэш
    cached = _get_cached(text)
    if cached:
        if TTS_TRIM_SILENCE:
            # Кэш уже обработан
            pass
        _play(cached)
        return

    wav_path = _new_wav()
    try:
        _xtts.tts_to_file(
            text=text,
            speaker_wav=XTTS_REFS,
            language="ru",
            file_path=wav_path,
            temperature=XTTS_TEMPERATURE,
            length_penalty=XTTS_LENGTH_PENALTY,
            speed=XTTS_SPEED,
        )
        if TTS_TRIM_SILENCE:
            _trim_silence(wav_path)
        _play(wav_path)
        # Сохраняем в кэш (только короткие фразы — до 200 символов)
        if len(text) <= 200:
            _put_cache(text, wav_path)
    finally:
        try:
            os.remove(wav_path)
        except OSError:
            pass


def _trim_silence(wav_path):
    """Удалить тишину в начале и конце wav-файла (уменьшает паузы).

    Использует sox если доступен, иначе ffmpeg, иначе пропускает.
    """
    tmp = wav_path + ".trim.wav"
    # Пробуем sox (лучший результат)
    try:
        r = subprocess.run(
            ["sox", wav_path, tmp, "silence", "1", "0.1", "0.1%", "reverse",
             "silence", "1", "0.1", "0.1%", "reverse"],
            capture_output=True, timeout=10,
        )
        if r.returncode == 0 and os.path.exists(tmp):
            os.replace(tmp, wav_path)
            return
    except FileNotFoundError:
        pass
    except Exception:
        pass
    # Пробуем ffmpeg
    try:
        r = subprocess.run(
            ["ffmpeg", "-y", "-i", wav_path, "-af",
             "silenceremove=start=1:duration=0.1:threshold=-50dB,"
             "areverse,silenceremove=start=1:duration=0.1:threshold=-50dB,areverse",
             tmp],
            capture_output=True, timeout=10,
        )
        if r.returncode == 0 and os.path.exists(tmp):
            os.replace(tmp, wav_path)
            return
    except FileNotFoundError:
        pass
    except Exception:
        pass
    # Ничего не доступно — оставляем как есть
    if os.path.exists(tmp):
        try:
            os.remove(tmp)
        except OSError:
            pass


def speak(text):
    """Озвучить текст. Порядок зависит от TTS_USE_SAY_ONLY:

    True  — саундборд -> say (мгновенно, без синтеза)
    False — саундборд -> XTTS -> Piper -> say (качественнее, но медленнее)

    Блокирует до конца проигрывания, но может быть прерван через stop_speaking().
    """
    if not text or not text.strip():
        return
    # 1) точная фраза есть в паке — играем оригинальный голос JARVIS
    clip = SOUNDBOARD.get(text.strip().lower())
    if clip and _play_clip(clip):
        return
    # 2) режим «только say» — мгновенный отклик
    if TTS_USE_SAY_ONLY:
        _play_say(text)
        return
    # 3) XTTS-клон голосом JARVIS (если модель загружена)
    if _xtts is not None:
        try:
            _xtts_speak(text)
            return
        except Exception as e:
            log.warning("Ошибка XTTS, fallback на Piper: %s", e)
    # 4) запасной синтез Piper, затем системный say
    try:
        _piper_speak(text)
    except Exception as e:
        log.warning("Piper недоступен, использую say: %s", e)
        _play_say(text)


def _play_say(text):
    """Системный say (прерываемый). Использует русский голос Milena если задан."""
    global _playing_proc
    cmd = ["say"]
    if TTS_SAY_VOICE:
        cmd += ["-v", TTS_SAY_VOICE]
    if TTS_SAY_RATE:
        cmd += ["-r", str(TTS_SAY_RATE)]
    cmd.append(text)
    with _playing_lock:
        _playing_proc = subprocess.Popen(cmd)
    try:
        _playing_proc.wait()
    finally:
        with _playing_lock:
            _playing_proc = None


_speak_thread = None


def speak_async(text):
    """Озвучить текст в фоновом потоке (не блокирует вызывающий код).

    Только одна асинхронная озвучка одновременно: новая отменяет старую.
    """
    global _speak_thread
    stop_speaking()
    _speak_thread = threading.Thread(target=speak, args=(text,), daemon=True)
    _speak_thread.start()


def wait_speaking(timeout=None):
    """Дождаться завершения фоновой озвучки."""
    if _speak_thread and _speak_thread.is_alive():
        _speak_thread.join(timeout=timeout)


def speak_streaming_parallel(sentences):
    """Озвучить список предложений.

    В режиме TTS_USE_SAY_ONLY — просто озвучивает каждое через say по очереди
    (мгновенно, без синтеза).

    В режиме XTTS/Piper — пока проигрывается N, синтезируется N+1.
    """
    if not sentences:
        return

    # Простой режим: say по предложениям
    if TTS_USE_SAY_ONLY:
        for sentence in sentences:
            if sentence.strip():
                log.info("Jarvis: %s", sentence)
                _play_say(sentence)
        return

    # Полный режим с параллельным синтезом
    import queue
    sync_q = queue.Queue(maxsize=2)  # буфер на 1 вперёд

    def _synthesizer():
        """Поток синтеза: генерирует wav для каждого предложения."""
        for i, sentence in enumerate(sentences):
            if not sentence.strip():
                continue
            # Проверяем кэш
            cached = _get_cached(sentence)
            if cached:
                sync_q.put(("cached", cached, i))
                continue
            # Синтезируем
            wav_path = _new_wav()
            try:
                if _xtts is not None:
                    _xtts.tts_to_file(
                        text=sentence, speaker_wav=XTTS_REFS, language="ru",
                        file_path=wav_path,
                        temperature=XTTS_TEMPERATURE,
                        length_penalty=XTTS_LENGTH_PENALTY,
                        speed=XTTS_SPEED,
                    )
                    if TTS_TRIM_SILENCE:
                        _trim_silence(wav_path)
                    if len(sentence) <= 200:
                        _put_cache(sentence, wav_path)
                else:
                    # Piper fallback
                    subprocess.run(
                        ["python3", "-m", "piper", "-m", PIPER_MODEL, "-f", wav_path],
                        input=sentence.encode("utf-8"), check=True,
                    )
                sync_q.put(("synth", wav_path, i))
            except Exception as e:
                log.warning("Синтез не удался: %s", e)
                sync_q.put(("error", sentence, i))
        sync_q.put(("done", None, -1))

    def _player():
        """Главный поток: проигрывает wav по мере готовности."""
        synth_thread = threading.Thread(target=_synthesizer, daemon=True)
        synth_thread.start()
        while True:
            kind, data, idx = sync_q.get()
            if kind == "done":
                break
            if kind == "cached":
                log.info("Jarvis: %s", sentences[idx])
                _play(data)
            elif kind == "synth":
                log.info("Jarvis: %s", sentences[idx])
                _play(data)
                try:
                    os.remove(data)
                except OSError:
                    pass
            elif kind == "error":
                # fallback на say
                log.info("Jarvis: %s", data)
                _play_say(data)

    _player()
