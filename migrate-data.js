import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(__dirname);
const MEMORY_DIR = join(ROOT, 'memory');

console.log('=== J.A.R.V.I.S. Data Migration ===\n');

mkdirSync(MEMORY_DIR, { recursive: true });

// 1. Dialog history: .jarvis_memory.json → memory/dialog.json
migrateFile(
  join(ROOT, '.jarvis_memory.json'),
  join(MEMORY_DIR, 'dialog.json'),
  'dialog history'
);

// 2. Memory store: .jarvis_memory_store.json → memory/store.json
migrateFile(
  join(ROOT, '.jarvis_memory_store.json'),
  join(MEMORY_DIR, 'store.json'),
  'memory store'
);

// 3. Briefing state: .jarvis_briefing_state.json → memory/briefing.json
migrateFile(
  join(ROOT, '.jarvis_briefing_state.json'),
  join(MEMORY_DIR, 'briefing.json'),
  'briefing state'
);

// 4. Work log: .jarvis_work_log.json → memory/worklog.json
migrateFile(
  join(ROOT, '.jarvis_work_log.json'),
  join(MEMORY_DIR, 'worklog.json'),
  'work log'
);

// 5. Extract facts from store.json into facts.json
try {
  const storePath = join(MEMORY_DIR, 'store.json');
  if (existsSync(storePath)) {
    const store = JSON.parse(readFileSync(storePath, 'utf8'));
    if (store.facts && store.facts.length) {
      writeFileSync(join(MEMORY_DIR, 'facts.json'), JSON.stringify(store.facts, null, 2), 'utf8');
      console.log(`  → Extracted ${store.facts.length} facts to facts.json`);
    }
  }
} catch (err) {
  console.warn('  Warning: could not extract facts:', err.message);
}

// 6. TTS cache stays in place
const ttsCacheDir = join(ROOT, '.tts_cache');
if (existsSync(ttsCacheDir)) {
  console.log(`  ✓ TTS cache preserved at .tts_cache/`);
}

// 7. Voice pack and models stay in place
const piperModel = join(ROOT, 'ru_RU-dmitri-medium.onnx');
if (existsSync(piperModel)) {
  console.log(`  ✓ Piper model preserved at root`);
}

console.log('\n✅ Migration complete!');
console.log(`   Data directory: ${MEMORY_DIR}`);
console.log('\nNext steps:');
console.log('  1. Copy .env.example to .env and configure');
console.log('  2. Run: npm install');
console.log('  3. Run: npm start');

function migrateFile(src, dst, name) {
  if (!existsSync(src)) {
    console.log(`  ⊘ ${name}: source not found, skipping`);
    return;
  }
  if (existsSync(dst)) {
    console.log(`  ⊘ ${name}: already migrated, skipping`);
    return;
  }
  try {
    const data = readFileSync(src, 'utf8');
    JSON.parse(data);
    writeFileSync(dst, data, 'utf8');
    console.log(`  ✓ ${name}: ${src} → ${dst}`);
  } catch (err) {
    console.error(`  ✗ ${name}: ${err.message}`);
  }
}
