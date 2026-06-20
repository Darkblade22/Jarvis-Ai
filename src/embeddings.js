import { embed } from './llm.js';
import { LLM_EMBED_MODEL, VECTORS_DIR } from './config.js';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

let _index = null;
let _metadata = [];
let _initialized = false;

const INDEX_PATH = join(VECTORS_DIR, 'index.bin');
const META_PATH = join(VECTORS_DIR, 'metadata.json');

async function init() {
  if (_initialized) return;
  _initialized = true;

  try {
    mkdirSync(VECTORS_DIR, { recursive: true });

    const hnswlib = await import('hnswlib-node');
    const HierarchicalNSW = hnswlib.default || hnswlib.HierarchicalNSW;

    _index = new HierarchicalNSW('cosine', 768);

    if (existsSync(INDEX_PATH) && existsSync(META_PATH)) {
      _index.readIndexSync(INDEX_PATH);
      _metadata = JSON.parse(readFileSync(META_PATH, 'utf8'));
    } else {
      _index.initIndex(1000, 16, 200, 42);
    }
  } catch (err) {
    console.warn('[embeddings] hnswlib not available, using fallback:', err.message);
    _index = null;
  }
}

export async function addMemory(text, meta = {}) {
  await init();
  const vector = await embed(text);
  if (!vector.length || !_index) return false;

  const id = _metadata.length;
  _index.addPoint(vector, id);
  _metadata.push({ text, ...meta, timestamp: Date.now() });

  try {
    _index.writeIndexSync(INDEX_PATH);
    writeFileSync(META_PATH, JSON.stringify(_metadata, null, 2), 'utf8');
  } catch {}

  return true;
}

export async function searchMemory(query, k = 5) {
  await init();
  if (!_index || !_metadata.length) return [];

  const vector = await embed(query);
  if (!vector.length) return [];

  try {
    const result = _index.searchKnn(vector, Math.min(k, _metadata.length));
    return result.neighbors.map((id, i) => ({
      text: _metadata[id]?.text || '',
      distance: result.distances[i],
      meta: _metadata[id] || {},
    }));
  } catch {
    return [];
  }
}

export function getMemoryCount() {
  return _metadata.length;
}

export function clearMemory() {
  _metadata = [];
  if (_index) {
    try { _index.initIndex(1000, 16, 200, 42); } catch {}
  }
  try {
    writeFileSync(META_PATH, '[]', 'utf8');
  } catch {}
}
