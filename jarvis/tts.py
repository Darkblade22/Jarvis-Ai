"""Синтез речи (TTS): саундборд -> XTTS -> Piper -> системный say.

speak() — синхронный (синтез + проигрывание), но прерываемый: stop_speaking()
мгновенно убивает текущее проигрывание. speak_async() запускает озвучку в потоке.
"""
import logging
import os
import subprocess
import tempfile
import threading

from .config import PACK_DIR, PIPER_MODEL, SOUNDBOARD, XTTS_REFS

log = logging.getLogger("jarvis.tts")

# XTTS — клонирование голоса JARVIS для произвольного текста.
os.environ.setdefault("COQUI_TOS_AGREED", "1")
_xtts = None

# Текущий процесс afplay — чтобы можно было прервать речь.
_playing_proc = None
_playing_lock = threading.Lock()


def load_xtts():
    """Загрузить модель XTTS один раз при старте (иначе первый ответ ~16 сек)."""
    global _xtts
    try:
        from TTS.api import TTS
        _xtts = TTS("tts_models/multilingual/multi-dataset/xtts_v2").to("cpu")
        log.info("🎙 XTTS (голос JARVIS) загружен")
    except Exception as e:
        log.warning("XTTS недоступен, останется Piper: %s", e)
        _xtts = None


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
    wav_path = _new_wav()
    try:
        _xtts.tts_to_file(text=text, speaker_wav=XTTS_REFS,
                          language="ru", file_path=wav_path)
        _play(wav_path)
    finally:
        try:
            os.remove(wav_path)
        except OSError:
            pass


def speak(text):
    """Озвучить текст. Порядок: точный клип -> XTTS -> Piper -> say.

    Блокирует до конца проигрывания, но может быть прерван через stop_speaking().
    """
    if not text or not text.strip():
        return
    # 1) точная фраза есть в паке — играем оригинальный голос JARVIS
    clip = SOUNDBOARD.get(text.strip().lower())
    if clip and _play_clip(clip):
        return
    # 2) XTTS-клон голосом JARVIS (если модель загружена)
    if _xtts is not None:
        try:
            _xtts_speak(text)
            return
        except Exception as e:
            log.warning("Ошибка XTTS, fallback на Piper: %s", e)
    # 3) запасной синтез Piper, затем системный say
    try:
        _piper_speak(text)
    except Exception as e:
        log.warning("Piper недоступен, использую say: %s", e)
        _play_say(text)


def _play_say(text):
    """Системный say как последний fallback (тоже прерываемый)."""
    global _playing_proc
    with _playing_lock:
        _playing_proc = subprocess.Popen(["say", text])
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
