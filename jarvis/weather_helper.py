"""Прокси к погоде — чтобы избежать циклических импортов.

briefing.py импортирует отсюда, а не из geo.py, чтобы разорвать
цепочку: briefing -> geo -> config (OK), briefing -> tts (OK).
"""
from .geo import weather

__all__ = ["weather"]
