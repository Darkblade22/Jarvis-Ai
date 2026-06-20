import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { generate } from './llm.js';

const execFileAsync = promisify(execFile);

export function extractVideoId(url) {
  const patterns = [
    /watch\?v=([\w-]{11})/,
    /youtu\.be\/([\w-]{11})/,
    /embed\/([\w-]{11})/,
    /shorts\/([\w-]{11})/,
  ];
  for (const p of patterns) {
    const m = url.match(p);
    if (m) return m[1];
  }
  return null;
}

export function isYoutubeUrl(url) {
  return url.includes('youtube.com') || url.includes('youtu.be');
}

async function runYtDlp(args) {
  try {
    const { stdout } = await execFileAsync('yt-dlp', args, {
      timeout: 30000,
      maxBuffer: 1024 * 1024,
    });
    return stdout;
  } catch (err) {
    return err.stdout || '';
  }
}

export async function getSubtitles(videoUrl, lang = 'ru') {
  const tmp = tmpdir();
  await runYtDlp([
    '--write-auto-sub', '--sub-lang', `${lang},a.${lang},en,a.en`,
    '--skip-download', '--sub-format', 'vtt',
    '-o', `${tmp}/jarvis_subs`,
    videoUrl,
  ]);
  const files = readdirSync(tmp).filter(f => f.startsWith('jarvis_subs') && (f.endsWith('.vtt') || f.endsWith('.srt')));
  if (!files.length) return '';
  const content = readFileSync(join(tmp, files[0]), 'utf8');
  for (const f of files) {
    try { unlinkSync(join(tmp, f)); } catch {}
  }
  return parseSubtitles(content);
}

function parseSubtitles(content) {
  const lines = content.split('\n');
  const cleaned = [];
  let prev = '';
  for (const line of lines) {
    const t = line.trim();
    if (!t || /^\d+$/.test(t) || t.includes('-->')) continue;
    if (/^<c>/.test(t)) continue;
    const stripped = t.replace(/<[^>]+>/g, '');
    if (stripped && stripped !== prev) {
      cleaned.push(stripped);
      prev = stripped;
    }
  }
  return cleaned.slice(0, 500).join(' ');
}

export async function getVideoInfo(url) {
  const output = await runYtDlp(['--print', '%(title)s|%(channel)s|%(duration_string)s', url]);
  const [title, channel, duration] = output.trim().split('|');
  return { title, channel, duration };
}

export async function summarizeVideo(url) {
  try {
    const info = await getVideoInfo(url);
    const subs = await getSubtitles(url);
    if (!subs) return `Не удалось получить субтитры для видео «${info.title}», сэр.`;
    const summary = await generate(
      `Сделай краткий пересказ видео (3-5 предложений на русском):\n\n${subs.slice(0, 4000)}`,
      'Ты делатель пересказов. Отвечай 3-5 предложениями на русском.',
      { numPredict: 200, temperature: 0.3 }
    );
    return summary || 'Не удалось сделать пересказ, сэр.';
  } catch (err) {
    return 'Не удалось обработать видео, сэр.';
  }
}
