"""YouTube: получение транскрипта видео и краткий пересказ.

Использует yt-dlp для загрузки субтитров, затем LLM для саммаризации.
Если субтитров нет — загружает аудио и транскрибирует через Whisper.
"""
import logging
import os
import subprocess
import tempfile

import requests

log = logging.getLogger("jarvis.youtube")


def extract_video_id(url):
    """Извлечь ID видео из YouTube URL."""
    import re
    patterns = [
        r"(?:youtube\.com/watch\?v=|youtu\.be/|youtube\.com/embed/)([\w-]{11})",
        r"youtube\.com/shorts/([\w-]{11})",
    ]
    for pat in patterns:
        m = re.search(pat, url)
        if m:
            return m.group(1)
    return ""


def is_youtube_url(url):
    """Является ли URL ссылкой на YouTube."""
    return "youtube.com" in url or "youtu.be" in url


def get_subtitles(video_url, lang="ru"):
    """Получить субтитры видео через yt-dlp.

    Возвращает текст субтитров или пустую строку.
    """
    tmpdir = tempfile.mkdtemp()
    try:
        # Пробуем загрузить русские субтитры, потом английские
        for sub_lang in (lang, "ru", "en", "a.ru", "a.en"):
            out = subprocess.run(
                ["yt-dlp", "--write-auto-sub", "--sub-lang", sub_lang,
                 "--skip-download", "--sub-format", "vtt",
                 "-o", os.path.join(tmpdir, "sub"),
                 video_url],
                capture_output=True, text=True, timeout=30,
            )
            # Ищем файл субтитров
            for f in os.listdir(tmpdir):
                if f.endswith(".vtt") or f.endswith(".srt"):
                    return _parse_subtitles(os.path.join(tmpdir, f))
        return ""
    except Exception as e:
        log.debug("Субтитры не получены: %s", e)
        return ""
    finally:
        try:
            import shutil
            shutil.rmtree(tmpdir)
        except Exception:
            pass


def _parse_subtitles(path):
    """Распарсить VTT/SRT файл → чистый текст."""
    import re
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            content = f.read()
        # Удаляем временные метки и теги VTT
        lines = []
        for line in content.split("\n"):
            line = line.strip()
            if not line:
                continue
            if line.isdigit():
                continue
            if "-->" in line:
                continue
            if line.startswith("WEBVTT"):
                continue
            if line.startswith("Kind:"):
                continue
            if line.startswith("Language:"):
                continue
            # Удаляем HTML-теги
            clean = re.sub(r'<[^>]+>', '', line)
            if clean.strip() and clean.strip() not in lines[-3:] if lines else True:
                lines.append(clean.strip())
        return " ".join(lines[:500])  # ограничиваем длину
    except Exception as e:
        log.debug("Парсинг субтитров: %s", e)
        return ""


def summarize_video(url):
    """Получить краткий пересказ YouTube видео.

    1. Извлекаем ID видео
    2. Получаем субтитры (автоматические или ручные)
    3. Если есть — LLM делает саммаризацию
    4. Если нет — сообщаем об ограничении
    """
    video_id = extract_video_id(url)
    if not video_id:
        return "Это не похоже на ссылку YouTube, сэр."

    # Получаем название видео
    title = ""
    try:
        out = subprocess.run(
            ["yt-dlp", "--get-title", url],
            capture_output=True, text=True, timeout=15,
        )
        title = out.stdout.strip()
    except Exception:
        pass

    # Получаем субтитры
    subs = get_subtitles(url)
    if not subs:
        if title:
            return f"Видео «{title}», сэр. К сожалению, субтитры недоступны — не могу сделать пересказ."
        return "Не удалось получить субтитры видео, сэр. Возможно, они отключены."

    # Саммаризация через LLM
    from .llm import generate
    summary = generate(
        f"Сделай краткий пересказ этого видео по субтитрам (3-5 предложений):\n\n{subs[:2000]}",
        system="Ты — ассистент, который делает краткие пересказы видео. "
               "Отвечай на русском, 3-5 предложений, по сути.",
        num_predict=200,
        temperature=0.3,
    )

    if title:
        return f"Видео «{title}», сэр. {summary}"
    return f"Пересказ видео, сэр. {summary}"


def get_video_info(url):
    """Базовая информация о видео: название, канал, длительность."""
    try:
        out = subprocess.run(
            ["yt-dlp", "--print", "%(title)s|%(channel)s|%(duration_string)s",
             "--skip-download", url],
            capture_output=True, text=True, timeout=15,
        )
        parts = out.stdout.strip().split("|")
        if len(parts) >= 3:
            return {"title": parts[0], "channel": parts[1], "duration": parts[2]}
        elif len(parts) >= 1:
            return {"title": parts[0], "channel": "", "duration": ""}
    except Exception as e:
        log.debug("Инфо о видео: %s", e)
    return {"title": "", "channel": "", "duration": ""}
