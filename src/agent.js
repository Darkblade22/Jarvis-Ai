import { generate } from './llm.js';
import { shell } from './osa.js';

export const AGENT_TRIGGERS = ['выполни', 'сделай на компьютере', 'запусти команду', 'выполнить команду', 'сам сделай'];

export const CONFIRM_WORDS = ['да', 'выполняй', 'выполни', 'подтвержд', 'давай', 'ага', 'конечно', 'разрешаю', 'ок', 'окей'];

export const AGENT_SYSTEM = (
  'Ты — помощник на macOS с оболочкой zsh. Тебе дают задачу на русском. ' +
  'Верни РОВНО ОДНУ команду shell, которая её решает. ' +
  'Только команду: без пояснений, без markdown, без обратных кавычек, одной строкой.'
);

// Денилист — это защита В ГЛУБИНУ (вторая линия). Первичный контроль — обязательное
// подтверждение пользователя (см. DANGEROUS_TOOLS в tools.js), где показывается сама команда.
// Здесь блокируем то, что нельзя выполнять даже с подтверждения: уничтожение данных,
// эскалацию, персистентность, «скачать-и-выполнить», эксфильтрацию.
const DANGEROUS_SUBSTR = [
  // Уничтожение данных
  'rm -rf', 'rm -r', 'rm -fr', 'mkfs', 'diskutil erase', 'diskutil reformat',
  'dd if=', 'dd of=', '> /dev/', 'shred', 'srm ', ':(){', 'fork()',
  // Привилегии / система
  'sudo', 'shutdown', 'reboot', 'halt', 'killall', 'csrutil', 'spctl', 'nvram',
  'chmod -r 000', 'mv / ', 'format ',
  // Персистентность
  'launchctl', 'crontab', 'osascript', 'defaults write',
  'launchagents', 'launchdaemons',
  // Скачать-и-выполнить / произвольный код (RCE-бутстрап)
  '| bash', '|bash', '| sh', '|sh', '| zsh', '|zsh', 'curl ', 'wget ',
  'python -c', 'python3 -c', 'perl -e', 'ruby -e', 'node -e', 'php -r',
  'base64 -d', 'base64 --decode', 'eval ',
  // Эксфильтрация / удалённый доступ
  'nc ', 'ncat ', 'telnet ', 'scp ', 'sftp ', 'ssh ',
  // Массовое удаление
  '-delete', '-exec rm',
];

export function isDangerous(cmd) {
  const low = cmd.toLowerCase();
  if (DANGEROUS_SUBSTR.some(d => low.includes(d))) return true;
  const tokens = cmd.match(/[^\s]+/g);
  if (!tokens) return false;
  const binary = tokens[0];
  if (binary === 'rm' && tokens.some(t => ['-r', '-rf', '-fr', '--recursive'].includes(t))) return true;
  if (['shutdown', 'reboot', 'halt', 'mkfs', 'dd', 'diskutil', 'sudo', 'shred', 'srm',
       'launchctl', 'crontab', 'osascript', 'nc', 'ncat', 'ssh', 'scp', 'sftp'].includes(binary)) return true;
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
