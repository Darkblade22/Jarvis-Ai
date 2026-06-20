import { generate } from './llm.js';
import { LLM_CODER_MODEL } from './config.js';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { shell } from './osa.js';
import { join, extname, basename, dirname, relative } from 'node:path';
import { readdirSync } from 'node:fs';
import { escapeShell, validatePathArg } from './sanitize.js';

const MAX_FILE_SIZE = 10000;
const CODE_EXTENSIONS = new Set(['.js', '.ts', '.jsx', '.tsx', '.py', '.json', '.css', '.html', '.md', '.sh', '.yml', '.yaml']);

export async function readCode(path) {
  const expanded = path.replace(/^~/, homedir());
  try {
    if (!existsSync(expanded)) return { error: `Файл ${path} не найден` };
    const stat = statSync(expanded);
    if (!stat.isFile()) return { error: `${path} — это каталог` };
    if (stat.size > MAX_FILE_SIZE) {
      return { path, content: readFileSync(expanded, 'utf8').slice(0, MAX_FILE_SIZE) + '\n… (файл обрезан)', truncated: true };
    }
    const content = readFileSync(expanded, 'utf8');
    return { path, content, lines: content.split('\n').length };
  } catch (err) {
    return { error: err.message };
  }
}

export async function editCode(path, find, replace) {
  const expanded = path.replace(/^~/, homedir());
  try {
    if (!existsSync(expanded)) return { error: `Файл ${path} не найден` };
    let content = readFileSync(expanded, 'utf8');
    if (!content.includes(find)) return { error: 'Фрагмент не найден в файле' };
    content = content.replace(find, replace);
    writeFileSync(expanded, content, 'utf8');
    return { success: true, path };
  } catch (err) {
    return { error: err.message };
  }
}

export async function searchCodebase(query, dir = '.') {
  const safeDir = validatePathArg(dir);
  try {
    const result = await shell(`grep -rn --include='*.{js,ts,py,jsx,tsx,css,html,md}' ${escapeShell(query)} ${escapeShell(safeDir)} | head -20`, 15);
    return result || 'Ничего не найдено';
  } catch {
    return 'Ничего не найдено';
  }
}

export async function listProjectFiles(dir = '.', maxDepth = 2) {
  const expanded = dir.replace(/^~/, homedir());
  const files = [];

  function walk(d, depth) {
    if (depth > maxDepth) return;
    try {
      const entries = readdirSync(d, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__pycache__') continue;
        const fullPath = join(d, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath, depth + 1);
        } else if (CODE_EXTENSIONS.has(extname(entry.name))) {
          files.push(relative(expanded, fullPath));
        }
      }
    } catch {}
  }

  walk(expanded, 0);
  return files.slice(0, 50);
}

export async function runTests(dir = '.') {
  const safeDir = validatePathArg(dir);
  try {
    const result = await shell(`cd ${escapeShell(safeDir)} && npm test 2>&1 | tail -30`, 60);
    return result || 'Тесты завершены';
  } catch (err) {
    return `Ошибка тестов: ${err.message}`;
  }
}

export async function gitStatus(dir = '.') {
  const safeDir = validatePathArg(dir);
  return shell(`cd ${escapeShell(safeDir)} && git status --short`, 10);
}

export async function gitDiff(dir = '.') {
  const safeDir = validatePathArg(dir);
  const result = await shell(`cd ${escapeShell(safeDir)} && git diff`, 10);
  return result?.slice(0, 500) || 'Нет изменений';
}

export async function installPackage(pkg) {
  const safePkg = pkg.replace(/[^a-zA-Z0-9@._/-]/g, '');
  if (!safePkg) return 'Неверное имя пакета';
  const result = await shell(`npm install ${escapeShell(safePkg)} 2>&1 | tail -5`, 60);
  return `Пакет ${safePkg} установлен`;
}

export async function aiEditFile(path, instruction) {
  const file = await readCode(path);
  if (file.error) return file.error;

  const response = await generate(
    `Вот содержимое файла ${path}:\n\n${file.content}\n\n\nЗадача: ${instruction}\n\nВерни ПОЛНОЕ новое содержимое файла. Только код, без пояснений.`,
    'Ты — AI-разработчик. Возвращай только код, без markdown, без пояснений.',
    { numPredict: 2000, temperature: 0.2, model: LLM_CODER_MODEL }
  );

  if (!response) return 'Не удалось сгенерировать код, сэр.';

  const expanded = path.replace(/^~/, homedir());
  try {
    writeFileSync(expanded, response, 'utf8');
    return `Файл ${path} обновлён, сэр.`;
  } catch (err) {
    return `Ошибка записи: ${err.message}`;
  }
}

export async function aiSuggestFix(path, bug) {
  const file = await readCode(path);
  if (file.error) return file.error;

  const response = await generate(
    `Файл: ${path}\n\n${file.content}\n\n\nПроблема: ${bug}\n\nПредложи исправление. Верни только изменённые части в формате:\nНАЙТИ:\n<старый код>\nЗАМЕНИТЬ:\n<новый код>`,
    'Ты — AI-отладчик. Отвечай в формате НАЙТИ/ЗАМЕНИТЬ.',
    { numPredict: 500, temperature: 0.1, model: LLM_CODER_MODEL }
  );

  return response || 'Не удалось предложить исправление, сэр.';
}
