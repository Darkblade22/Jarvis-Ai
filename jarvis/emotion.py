"""Эмоциональный интеллект: анализ голоса пользователя.

Анализирует аудио-характеристики (громкость, темп, паузы) для определения:
- усталость (низкая энергия, медленный темп)
- раздражение (резкие всплески громкости)
- стресс (неровный темп, частые паузы)
- хорошее настроение (ровный энергичный темп)

Результат используется в SYSTEM_PROMPT для адаптации тона ответов.
"""
import logging

import numpy as np

log = logging.getLogger("jarvis.emotion")

_LAST_EMOTION = "нейтральное"


def analyze_audio(audio_path):
    """Анализировать wav-файл и определить эмоциональное состояние.

    Возвращает dict: {"emotion": str, "energy": float, "tempo": float}
    """
    global _LAST_EMOTION
    try:
        import scipy.io.wavfile as wav
        fs, data = wav.read(audio_path)
        if data.ndim > 1:
            data = data[:, 0]
        data = data.astype(np.float32)

        # Энергия (RMS)
        rms = float(np.sqrt(np.mean(data ** 2))) if data.size else 0.0

        # Темп: количество переходов через ноль (zero-crossing rate)
        if data.size > 1:
            zcr = float(np.mean(np.abs(np.diff(np.sign(data))) > 0))
        else:
            zcr = 0.0

        # Длительность пауз: доля тишины (значения ниже порога)
        threshold = max(100.0, rms * 0.3)
        silence_ratio = float(np.mean(np.abs(data) < threshold))

        # Классификация
        if rms < 500 and zcr < 0.05:
            emotion = "усталость"
        elif rms > 3000 and zcr > 0.15:
            emotion = "раздражение"
        elif silence_ratio > 0.5:
            emotion = "стресс"
        elif rms > 1500 and zcr > 0.1:
            emotion = "хорошее настроение"
        else:
            emotion = "нейтральное"

        _LAST_EMOTION = emotion
        log.debug("Эмоция: %s (RMS=%.0f, ZCR=%.3f, тишина=%.2f)",
                  emotion, rms, zcr, silence_ratio)
        return {"emotion": emotion, "energy": rms, "tempo": zcr,
                "silence": silence_ratio}
    except Exception as e:
        log.debug("Анализ эмоций не удался: %s", e)
        return {"emotion": "нейтральное", "energy": 0, "tempo": 0, "silence": 0}


def get_last_emotion():
    """Последнее определённое эмоциональное состояние."""
    return _LAST_EMOTION


def get_emotion_context():
    """Контекст для SYSTEM_PROMPT — текущее эмоциональное состояние."""
    emotion = _LAST_EMOTION
    if emotion == "усталость":
        return "Пользователь звучит уставшим — будь короче и предложи отдых."
    if emotion == "раздражение":
        return "Пользователь звучит раздражённо — будь предельно кратким и спокойным."
    if emotion == "стресс":
        return "Пользователь в стрессе — предложи перерыв, будь supportive."
    if emotion == "хорошее настроение":
        return "Пользователь в хорошем настроении — можно быть чуть ироничнее."
    return ""
