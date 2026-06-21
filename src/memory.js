import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { STORE_FILE, FACTS_FILE, MEMORY_DIR } from './config.js';
import { writeJsonAtomic } from './fsutil.js';
import * as embeddings from './embeddings.js';

let _store = null;

function load() {
  if (_store) return _store;
  _store = { projects: [], clients: [], goals: [], tasks: [], prefs: {}, facts: [] };
  try {
    mkdirSync(MEMORY_DIR, { recursive: true });
    if (existsSync(STORE_FILE)) {
      const data = JSON.parse(readFileSync(STORE_FILE, 'utf8'));
      for (const key of Object.keys(_store)) {
        if (data[key] !== undefined) _store[key] = data[key];
      }
    }
    if (existsSync(FACTS_FILE)) {
      const facts = JSON.parse(readFileSync(FACTS_FILE, 'utf8'));
      if (Array.isArray(facts)) _store.facts = facts;
    }
  } catch { /* first run */ }
  return _store;
}

function save() {
  const s = load();
  try {
    writeJsonAtomic(STORE_FILE, {
      projects: s.projects, clients: s.clients, goals: s.goals, tasks: s.tasks, prefs: s.prefs,
    });
    writeJsonAtomic(FACTS_FILE, s.facts);
  } catch (err) {
    console.error('[memory] save error:', err.message);
  }
}

export function addProject(name, description = '', status = 'active') {
  const s = load();
  for (const p of s.projects) {
    if (p.name.toLowerCase() === name.toLowerCase()) {
      p.description = description;
      p.status = status;
      save();
      return `Проект «${name}» обновлён, сэр.`;
    }
  }
  s.projects.push({ name, description, status });
  save();
  return `Проект «${name}» сохранён, сэр.`;
}

export function getProjects(status = null) {
  const s = load();
  return status ? s.projects.filter(p => p.status === status) : s.projects;
}

export function listProjects() {
  const s = load();
  if (!s.projects.length) return 'У вас пока нет сохранённых проектов, сэр.';
  const lines = s.projects.map(p => {
    const marker = p.status === 'active' ? '●' : '○';
    let line = `${marker} ${p.name}`;
    if (p.description) line += ` — ${p.description}`;
    return line;
  });
  return 'Ваши проекты, сэр: ' + lines.join('. ') + '.';
}

export function removeProject(name) {
  const s = load();
  const before = s.projects.length;
  s.projects = s.projects.filter(p => p.name.toLowerCase() !== name.toLowerCase());
  if (s.projects.length < before) {
    save();
    return `Проект «${name}» удалён, сэр.`;
  }
  return `Проект «${name}» не найден, сэр.`;
}

export function addTask(text, priority = 'normal') {
  const s = load();
  s.tasks.push({ text, priority, status: 'open' });
  save();
  return `Задача «${text}» добавлена, сэр.`;
}

export function getTasks(status = 'open') {
  const s = load();
  return s.tasks.filter(t => t.status === status);
}

export function listTasks() {
  const s = load();
  const tasks = s.tasks.filter(t => t.status === 'open');
  if (!tasks.length) return 'Нет открытых задач, сэр.';
  const lines = tasks.map(t => {
    const mark = t.priority === 'high' ? '❗' : '•';
    return `${mark} ${t.text}`;
  });
  return 'Ваши задачи, сэр: ' + lines.join('. ') + '.';
}

export function completeTask(text) {
  const s = load();
  for (const t of s.tasks) {
    if (t.status === 'open' && t.text.toLowerCase().includes(text.toLowerCase())) {
      t.status = 'done';
      save();
      return `Задача «${t.text}» отмечена выполненной, сэр.`;
    }
  }
  return 'Не нашёл такой задачи, сэр.';
}

export function addGoal(text, deadline = '') {
  const s = load();
  s.goals.push({ text, deadline, status: 'active' });
  save();
  return `Цель «${text}» сохранена, сэр.`;
}

export function getGoals(status = 'active') {
  const s = load();
  return s.goals.filter(g => g.status === status);
}

export function listGoals() {
  const s = load();
  const goals = s.goals.filter(g => g.status === 'active');
  if (!goals.length) return 'У вас нет активных целей, сэр.';
  return 'Ваши цели, сэр: ' + goals.map(g => g.text).join('. ') + '.';
}

export function setPref(key, value) {
  const s = load();
  s.prefs[key] = value;
  save();
  return `Запомнил: ${key} — ${value}, сэр.`;
}

export function getPref(key, fallback = null) {
  const s = load();
  return s.prefs[key] ?? fallback;
}

export function addFact(text) {
  const s = load();
  if (!s.facts.includes(text)) {
    s.facts.push(text);
    save();
    // Индексируем в вектор-базу для семантического поиска (не блокируя; тихо
    // деградирует, если embed-модель недоступна).
    embeddings.addMemory(text, { type: 'fact' }).catch(() => {});
  }
  return `Запомнил: ${text}, сэр.`;
}

export function getFacts() {
  return load().facts;
}

export function removeFact(text) {
  const s = load();
  const before = s.facts.length;
  s.facts = s.facts.filter(f => !f.toLowerCase().includes(text.toLowerCase()));
  if (s.facts.length < before) {
    save();
    return 'Удалено из памяти, сэр.';
  }
  return 'Не нашёл такого факта, сэр.';
}

export function getContextStr() {
  const s = load();
  const parts = [];
  const activeProjects = s.projects.filter(p => p.status === 'active').map(p => p.name);
  if (activeProjects.length) parts.push('проекты: ' + activeProjects.join(', '));
  const openTasks = s.tasks.filter(t => t.status === 'open').map(t => t.text);
  if (openTasks.length) parts.push('задачи: ' + openTasks.slice(0, 5).join('; '));
  const activeGoals = s.goals.filter(g => g.status === 'active').map(g => g.text);
  if (activeGoals.length) parts.push('цели: ' + activeGoals.slice(0, 3).join('; '));
  if (s.facts.length) parts.push('факты: ' + s.facts.slice(0, 5).join('; '));
  if (!parts.length) return '';
  return 'Память о пользователе — ' + parts.join('. ') + '.';
}
