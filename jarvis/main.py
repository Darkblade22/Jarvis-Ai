"""Точка входа: главный цикл прослушивания и диалога."""
import logging
import re

from . import ptt, state
from .agent import AGENT_TRIGGERS, run_agent
from .commands import handle_command
from .config import (
    DEBUG, FOLLOWUP_MAX_SEC, FOLLOWUP_SILENCE_SEC, OLLAMA_URL,
    STOP_WORDS, USE_TOOL_CALLING, WAKE_FAST_MODEL, WHISPER_MODEL,
)
from .llm import ask, ask_stream, history, is_available, load_history, reset_history
from .stt import has_wake, listen_utterance, strip_wake_word, transcribe, cleanup
from .tools import ask_with_tools
from .tts import load_xtts, speak, stop_speaking

log = logging.getLogger("jarvis.main")

# Разделитель предложений: . ! ? … и перевод строки.
_SENTENCE_END = re.compile(r"[.!?…\n]")


def _speak_streaming(text):
    """Озвучить ответ LLM по предложениям — первое предложение звучит быстрее.

    Накапливает куски из ask_stream до конца предложения, озвучивает сразу.
    """
    buf = ""
    for chunk in text:
        buf += chunk
        # озвучиваем целые предложения по мере готовности
        while _SENTENCE_END.search(buf):
            m = _SENTENCE_END.search(buf)
            idx = m.end()
            sentence = buf[:idx].strip()
            buf = buf[idx:]
            if sentence:
                log.info("Jarvis: %s", sentence)
                speak(sentence)
    # остаток без точки в конце
    if buf.strip():
        log.info("Jarvis: %s", buf.strip())
        speak(buf.strip())


def respond(command):
    """Обработка одной реплики: команда -> tool-calling/агент -> LLM (стриминг)."""
    log.info("Ты: %s", command)
    # прерываем любую текущую речь перед новой командой
    stop_speaking()
    # 1) быстрые локальные команды (регулярки, без LLM)
    result = handle_command(command)
    if result is not None:
        if result:  # пустая строка = действие уже само озвучилось (напр. сцена)
            log.info("Jarvis: %s", result)
            speak(result)
        return
    # 2) tool-calling: LLM сама выбирает инструмент или отвечает чатом
    if USE_TOOL_CALLING:
        out = ask_with_tools(history(), command)
        results = out.get("tool_results")
        if results:
            for r in results:
                log.info("Jarvis: %s", r)
                speak(r)
            return
        content = out.get("content")
        if content:
            log.info("Jarvis: %s", content)
            speak(content)
            return
        # пустой ответ — fallback на стриминг чата
    # 3) fallback: shell-агент по триггеру + стриминг чата с памятью
    if any(tr in command.lower() for tr in AGENT_TRIGGERS):
        run_agent(command)
        return
    _speak_streaming(ask_stream(command))


def _listen_and_transcribe(max_seconds=None, silence_sec=None, wake_filter=False):
    """Прослушать фразу, распознать, вернуть (text, audio_path).

    wake_filter=True — режим ожидания слова-активации: если включён
    WAKE_FAST_MODEL, фраза сначала прогоняется через быструю модель; medium
    включается только когда услышано имя (экономит CPU на «не-Джарвис» фразах).
    """
    kwargs = {}
    if max_seconds is not None:
        kwargs["max_seconds"] = max_seconds
    if silence_sec is not None:
        kwargs["silence_sec"] = silence_sec
    audio = listen_utterance(**kwargs)
    if not audio:
        return "", None
    if wake_filter and WAKE_FAST_MODEL:
        fast = transcribe(audio, WAKE_FAST_MODEL).strip()
        if fast and DEBUG:
            log.debug("[быстрый слой] %r", fast)
        if not has_wake(fast):
            # имя не услышано — medium не запускаем
            return "", audio
        # имя услышано — точная транскрипция для команды
        text = transcribe(audio, WHISPER_MODEL).strip()
    else:
        text = transcribe(audio).strip()
    if text and DEBUG:
        log.debug("[слышу] %r", text)
    return text, audio


def main():
    """Запуск ассистента."""
    if not is_available():
        log.warning("Ollama не отвечает на %s — запустите `ollama serve`", OLLAMA_URL)

    load_history()  # восстанавливаем контекст прошлой сессии
    load_xtts()     # грузим голос JARVIS один раз при старте (~16 сек)
    ptt.start()     # push-to-talk (no-op если выключен)

    log.info("🟢 Джарвис активен. Скажи «Джарвис ...», чтобы дать команду. (Ctrl+C — выход)")
    speak("Джарвис к вашим услугам, сэр.")

    try:
        while True:
            # Push-to-talk: если нажата горячая клавиша — слушаем без wake-word
            if ptt.consume():
                stop_speaking()
                text, audio = _listen_and_transcribe()
                if audio:
                    cleanup(audio)
                if text:
                    respond(text)
                continue

            text, audio = _listen_and_transcribe(wake_filter=True)
            if audio:
                cleanup(audio)
            if not text or not has_wake(text):
                continue  # реагируем только на имя

            command = strip_wake_word(text)
            if not command:
                speak("Да, сэр?")
            else:
                respond(command)

            # После музыкальной сцены не входим в диалог — иначе реагируем на песню.
            if state.suppress_followup:
                state.suppress_followup = False
                continue

            # НЕПРЕРЫВНЫЙ ДИАЛОГ: дальше слушаем без слова-активации
            while True:
                ftext, faudio = _listen_and_transcribe(
                    max_seconds=FOLLOWUP_MAX_SEC,
                    silence_sec=FOLLOWUP_SILENCE_SEC,
                )
                if faudio:
                    cleanup(faudio)
                if not ftext:
                    break
                flow = ftext.lower()
                if any(s in flow for s in STOP_WORDS):
                    speak("Всегда к вашим услугам, сэр.")
                    reset_history()  # разговор окончен — забываем контекст
                    break
                if has_wake(flow):  # снова назвали имя — просто убираем
                    ftext = strip_wake_word(ftext)
                if ftext:
                    respond(ftext)
    except KeyboardInterrupt:
        log.info("Выход.")
        stop_speaking()
        speak("Всегда к вашим услугам, сэр.")
