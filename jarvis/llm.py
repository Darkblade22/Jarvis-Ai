"""Общение с LLM (Ollama): генерация и чат с памятью диалога."""
import json
import logging
import os

import requests

from .config import (
    LLM_KEEP_ALIVE, LLM_MAX_TOKENS, LLM_MODEL, LLM_NUM_THREAD,
    LLM_TEMPERATURE, LLM_TIMEOUT,
    MAX_HISTORY, MEMORY_FILE, OLLAMA_URL, SYSTEM_PROMPT,
)

log = logging.getLogger("jarvis.llm")

# Порог для сжатия: если история > MAX_HISTORY + COMPRESS_OVERFLOW,
# старые реплики саммаризируются в одну.
COMPRESS_OVERFLOW = 4
_compressed_summary = ""  # кэш саммаризации старых реплик


def _maybe_compress():
    """Если история слишком длинная — сжимаем старые реплики в саммари.

    Оставляем последние MAX_HISTORY реплик как есть, старые — через LLM
    в одну строку «раньше мы обсуждали: …».
    """
    global _compressed_summary
    if len(_history) <= MAX_HISTORY + COMPRESS_OVERFLOW:
        return
    to_compress = _history[:len(_history) - MAX_HISTORY]
    recent = _history[len(_history) - MAX_HISTORY:]

    text_parts = []
    for msg in to_compress:
        prefix = "Пользователь" if msg["role"] == "user" else "Джарвис"
        text_parts.append(f"{prefix}: {msg['content']}")
    full_text = "\n".join(text_parts)

    summary = generate(
        f"Сделай краткую выжимку этого диалога (1-2 предложения, на русском):\n\n{full_text}",
        system="Ты делатель выжимок. Отвечай 1-2 предложениями на русском.",
        num_predict=80,
        temperature=0.0,
    )
    if summary:
        _compressed_summary = summary
        _history.clear()
        _history.extend(recent)
        log.debug("Контекст сжат: %d -> %d реплик", len(to_compress) + len(recent), len(recent))


def get_compressed_summary():
    """Саммари старых реплик диалога (для injection в system prompt)."""
    return _compressed_summary


def _strip_think(answer):
    """Отрезает блок размышлений <think>...</think> у think-моделей."""
    if "</think>" in answer:
        answer = answer.split("</think>", 1)[1].strip()
    return answer


def generate(prompt, system, num_predict=120, temperature=0.0):
    """Одноразовая генерация (без памяти) — для агента."""
    try:
        r = requests.post(
            f"{OLLAMA_URL}/api/generate",
            json={
                "model": LLM_MODEL,
                "system": system,
                "prompt": prompt,
                "stream": False,
                "think": False,
                "keep_alive": LLM_KEEP_ALIVE,
                "options": {
                    "num_predict": num_predict,
                    "temperature": temperature,
                    "num_thread": LLM_NUM_THREAD,
                },
            },
            timeout=LLM_TIMEOUT,
        )
        answer = r.json().get("response", "").strip()
    except Exception as e:
        log.error("Ошибка LLM (generate): %s", e)
        return ""
    return _strip_think(answer)


# Память диалога: последние реплики, чтобы Джарвис помнил контекст беседы.
_history = []  # [{"role": "user"|"assistant", "content": ...}]


def _persist():
    """Сохранить историю диалога на диск (между сессиями)."""
    try:
        with open(MEMORY_FILE, "w", encoding="utf-8") as f:
            json.dump(_history, f, ensure_ascii=False)
    except Exception as e:
        log.debug("Не удалось сохранить память: %s", e)


def load_history():
    """Загрузить историю диалога с прошлой сессии."""
    try:
        with open(MEMORY_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, list):
            _history.clear()
            _history.extend(data[-MAX_HISTORY:])
            log.debug("Восстановлено %d реплик из памяти.", len(_history))
    except FileNotFoundError:
        pass
    except Exception as e:
        log.debug("Не удалось загрузить память: %s", e)


def reset_history():
    """Очистить память диалога (например, при завершении разговора)."""
    _history.clear()
    _persist()


def history():
    """Ссылка на список истории диалога (для tool-calling)."""
    return _history


def _trim():
    if len(_history) > MAX_HISTORY:
        del _history[:len(_history) - MAX_HISTORY]


def ask(text):
    """Чат с памятью диалога. Возвращает ответ ассистента."""
    _history.append({"role": "user", "content": text})
    messages = [{"role": "system", "content": SYSTEM_PROMPT}] + _history
    try:
        r = requests.post(
            f"{OLLAMA_URL}/api/chat",
            json={
                "model": LLM_MODEL,
                "messages": messages,
                "stream": False,
                "think": False,
                "keep_alive": LLM_KEEP_ALIVE,
                "options": {
                    "num_predict": LLM_MAX_TOKENS,
                    "temperature": LLM_TEMPERATURE,
                    "num_thread": LLM_NUM_THREAD,
                },
            },
            timeout=LLM_TIMEOUT,
        )
        answer = r.json().get("message", {}).get("content", "").strip()
    except Exception as e:
        log.error("Ошибка LLM (chat): %s", e)
        _history.pop()  # неудачную реплику не храним
        return "Связь с мозгом потеряна, сэр. Запущен ли Ollama?"

    answer = _strip_think(answer)
    _history.append({"role": "assistant", "content": answer})
    _trim()
    _maybe_compress()
    _persist()
    return answer


def ask_stream(text):
    """Чат с памятью диалога со стримингом. Yield'ит куски текста по мере генерации.

    В конце добавляет полный ответ в историю. Вызывающий код накапливает
    куски до конца предложения и озвучивает каждое предложение сразу —
    разговор становится заметно живее (первый отклик раньше).
    """
    _history.append({"role": "user", "content": text})
    messages = [{"role": "system", "content": SYSTEM_PROMPT}] + _history
    full = []
    try:
        r = requests.post(
            f"{OLLAMA_URL}/api/chat",
            json={
                "model": LLM_MODEL,
                "messages": messages,
                "stream": True,
                "think": False,
                "keep_alive": LLM_KEEP_ALIVE,
                "options": {
                    "num_predict": LLM_MAX_TOKENS,
                    "temperature": LLM_TEMPERATURE,
                    "num_thread": LLM_NUM_THREAD,
                },
            },
            timeout=LLM_TIMEOUT,
            stream=True,
        )
        for line in r.iter_lines():
            if not line:
                continue
            chunk = r.json() if False else None
            import json as _json
            try:
                obj = _json.loads(line)
            except Exception:
                continue
            piece = obj.get("message", {}).get("content", "")
            if piece:
                full.append(piece)
                yield piece
            if obj.get("done"):
                break
    except Exception as e:
        log.error("Ошибка LLM (stream): %s", e)
        if not full:
            _history.pop()
            yield "Связь с мозгом потеряна, сэр. Запущен ли Ollama?"
            return

    answer = _strip_think("".join(full)).strip()
    # заменяем последнюю (user) реплику корректным ответом
    if _history and _history[-1]["role"] == "user":
        _history.append({"role": "assistant", "content": answer})
    _trim()
    _maybe_compress()
    _persist()


def is_available():
    """Запущен ли Ollama — чтобы предупредить при старте, а не на первой команде."""
    try:
        requests.get(OLLAMA_URL, timeout=3)
        return True
    except Exception:
        return False
