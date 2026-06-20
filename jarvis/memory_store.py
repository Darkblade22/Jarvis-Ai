"""Долговременная память пользователя.

Хранит на диске:
- проекты (название, описание, статус)
- клиентов (имя, компания, проект)
- цели (текст, дедлайн, статус)
- задачи (текст, приоритет, статус)
- предпочтения (ключ-значение)
- факты (произвольные знания, которые Jarvis запомнил)

Структура JSON-файла:
{
  "projects": [{"name": "...", "description": "...", "status": "active"}],
  "clients":  [{"name": "...", "company": "...", "project": "..."}],
  "goals":    [{"text": "...", "deadline": "...", "status": "active"}],
  "tasks":    [{"text": "...", "priority": "high", "status": "open"}],
  "prefs":    {"key": "value"},
  "facts":    ["..."]
}
"""
import json
import logging
import os

from .config import MEMORY_STORE_FILE

log = logging.getLogger("jarvis.memory_store")

_store = None


def _load():
    """Загрузить хранилище с диска (лениво)."""
    global _store
    if _store is not None:
        return _store
    _store = {
        "projects": [],
        "clients": [],
        "goals": [],
        "tasks": [],
        "prefs": {},
        "facts": [],
    }
    try:
        with open(MEMORY_STORE_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        for key in _store:
            if key in data:
                _store[key] = data[key]
        log.debug("Память загружена: %d проектов, %d задач, %d целей",
                  len(_store["projects"]), len(_store["tasks"]), len(_store["goals"]))
    except FileNotFoundError:
        pass
    except Exception as e:
        log.debug("Не удалось загрузить память: %s", e)
    return _store


def _save():
    """Сохранить хранилище на диск."""
    s = _load()
    try:
        with open(MEMORY_STORE_FILE, "w", encoding="utf-8") as f:
            json.dump(s, f, ensure_ascii=False, indent=2)
    except Exception as e:
        log.warning("Не удалось сохранить память: %s", e)


# --- Проекты ---

def add_project(name, description="", status="active"):
    s = _load()
    # не дублируем
    for p in s["projects"]:
        if p["name"].lower() == name.lower():
            p["description"] = description
            p["status"] = status
            _save()
            return f"Проект «{name}» обновлён, сэр."
    s["projects"].append({"name": name, "description": description, "status": status})
    _save()
    return f"Проект «{name}» сохранён, сэр."


def get_projects(status=None):
    s = _load()
    projects = s["projects"]
    if status:
        projects = [p for p in projects if p["status"] == status]
    return projects


def list_projects():
    s = _load()
    if not s["projects"]:
        return "У вас пока нет сохранённых проектов, сэр."
    lines = []
    for p in s["projects"]:
        marker = "●" if p["status"] == "active" else "○"
        lines.append(f"{marker} {p['name']}")
        if p["description"]:
            lines[-1] += f" — {p['description']}"
    return "Ваши проекты, сэр: " + ". ".join(lines) + "."


def remove_project(name):
    s = _load()
    before = len(s["projects"])
    s["projects"] = [p for p in s["projects"]
                     if p["name"].lower() != name.lower()]
    if len(s["projects"]) < before:
        _save()
        return f"Проект «{name}» удалён, сэр."
    return f"Проект «{name}» не найден, сэр."


# --- Задачи ---

def add_task(text, priority="normal"):
    s = _load()
    s["tasks"].append({"text": text, "priority": priority, "status": "open"})
    _save()
    return f"Задача «{text}» добавлена, сэр."


def get_tasks(status="open"):
    s = _load()
    return [t for t in s["tasks"] if t["status"] == status]


def list_tasks():
    s = _load()
    tasks = [t for t in s["tasks"] if t["status"] == "open"]
    if not tasks:
        return "Нет открытых задач, сэр."
    lines = []
    for i, t in enumerate(tasks, 1):
        mark = "❗" if t["priority"] == "high" else "•"
        lines.append(f"{mark} {t['text']}")
    return "Ваши задачи, сэр: " + ". ".join(lines) + "."


def complete_task(text):
    s = _load()
    for t in s["tasks"]:
        if t["status"] == "open" and text.lower() in t["text"].lower():
            t["status"] = "done"
            _save()
            return f"Задача «{t['text']}» отмечена выполненной, сэр."
    return f"Не нашёл такой задачи, сэр."


# --- Цели ---

def add_goal(text, deadline=""):
    s = _load()
    s["goals"].append({"text": text, "deadline": deadline, "status": "active"})
    _save()
    return f"Цель «{text}» сохранена, сэр."


def get_goals(status="active"):
    s = _load()
    return [g for g in s["goals"] if g["status"] == status]


def list_goals():
    s = _load()
    goals = [g for g in s["goals"] if g["status"] == "active"]
    if not goals:
        return "У вас нет активных целей, сэр."
    lines = [g["text"] for g in goals]
    return "Ваши цели, сэр: " + ". ".join(lines) + "."


# --- Предпочтения ---

def set_pref(key, value):
    s = _load()
    s["prefs"][key] = value
    _save()
    return f"Запомнил: {key} — {value}, сэр."


def get_pref(key, default=None):
    s = _load()
    return s["prefs"].get(key, default)


# --- Факты ---

def add_fact(text):
    s = _load()
    if text not in s["facts"]:
        s["facts"].append(text)
        _save()
    return f"Запомнил: {text}, сэр."


def get_facts():
    s = _load()
    return s["facts"]


def remove_fact(text):
    s = _load()
    before = len(s["facts"])
    s["facts"] = [f for f in s["facts"] if text.lower() not in f.lower()]
    if len(s["facts"]) < before:
        _save()
        return "Удалено из памяти, сэр."
    return "Не нашёл такого факта, сэр."


# --- Сводка для SYSTEM_PROMPT ---

def get_context_str():
    """Сводка памяти для injection в контекст LLM."""
    s = _load()
    parts = []
    active_projects = [p["name"] for p in s["projects"] if p["status"] == "active"]
    if active_projects:
        parts.append("проекты: " + ", ".join(active_projects))
    open_tasks = [t["text"] for t in s["tasks"] if t["status"] == "open"]
    if open_tasks:
        parts.append("задачи: " + "; ".join(open_tasks[:5]))
    active_goals = [g["text"] for g in s["goals"] if g["status"] == "active"]
    if active_goals:
        parts.append("цели: " + "; ".join(active_goals[:3]))
    if s["facts"]:
        parts.append("факты: " + "; ".join(s["facts"][:5]))
    if not parts:
        return ""
    return "Память о пользователе — " + ". ".join(parts) + "."
