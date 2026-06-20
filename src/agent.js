import { generate } from './llm.js';
import { shell } from './osa.js';

export const AGENT_TRIGGERS = ['выполни', 'сделай на компьютере', 'запусти команду', 'выполнить команду', 'сам сделай'];

export const CONFIRM_WORDS = ['да', 'выполняй', 'выполни', 'подтвержд', 'давай', 'ага', 'конечно', 'разрешаю', 'ок', 'окей'];

export const AGENT_SYSTEM = (
  'Ты — помощник на macOS с оболочкой zsh. Тебе дают задачу на русском. ' +
  'Верни РОВНО ОДНУ команду shell, которая её решает. ' +
  'Только команду: без пояснений, без markdown, без обратных кавычек, одной строкой.'
);

const DANGEROUS_SUBSTR = [
  'rm -rf', 'rm -r', 'sudo', 'mkfs', 'diskutil erase', 'dd if=',
  ':(){', '> /dev/', 'shutdown', 'reboot', 'killall', 'chmod -r 000',
  'mv / ', 'format ', 'fork', '> /dev/sda', 'eval',
];

export function isDangerous(cmd) {
  const low = cmd.toLowerCase();
  if (DANGEROUS_SUBSTR.some(d => low.includes(d))) return true;
  const tokens = cmd.match(/[^\s]+/g);
  if (!tokens) return false;
  const binary = tokens[0];
  if (binary === 'rm' && tokens.some(t => ['-r', '-rf', '-fr', '--recursive'].includes(t))) return true;
  if (['shutdown', 'reboot', 'halt', 'mkfs', 'dd', 'diskutil', 'sudo'].includes(binary)) return true;
  return false;
}

export async function runAgent(task, { speak, listen, transcribe } = {}) {
  let cmd = await generate(task, AGENT_SYSTEM, { numPredict: 120, temperature: 0.0 });
  cmd = cmd.trim().replace(/`/g, '').trim();
  if (cmd.includes('\n')) cmd = cmd.split('\n')[0].trim();
  if (!cmd) {
    if (speak) speak("Не смог придумать команду, сэр.");
    return;
  }

  if (isDangerous(cmd)) {
    if (speak) speak("Эта команда выглядит опасной, я её не выполню, сэр.");
    return;
  }

  if (speak) speak("Собираюсь выполнить команду. Подтвердите?");

  if (listen && transcribe) {
    const audio = await listen(6);
    const ctext = (audio ? (await transcribe(audio) || '').toLowerCase() : '');
    if (!CONFIRM_WORDS.some(w => ctext.includes(w))) {
      if (speak) speak("Отменено, сэр.");
      return;
    }
  }

  try {
    const result = await shell(cmd, 30);
    if (speak) speak(result ? `Готово. ${result.slice(0, 200)}` : 'Готово, сэр.');
    return result;
  } catch (err) {
    if (speak) speak("Не удалось выполнить, сэр.");
    return '';
  }
}
