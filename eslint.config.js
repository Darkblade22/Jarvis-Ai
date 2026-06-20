import js from '@eslint/js';

const nodeGlobals = {
  process: 'readonly', console: 'readonly', fetch: 'readonly', Buffer: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly',
  clearInterval: 'readonly', URL: 'readonly', AbortSignal: 'readonly',
  TextDecoder: 'readonly', TextEncoder: 'readonly', __dirname: 'readonly',
  fetchTimeout: 'readonly', structuredClone: 'readonly',
};

const browserGlobals = {
  window: 'readonly', document: 'readonly', localStorage: 'readonly',
  WebSocket: 'readonly', fetch: 'readonly', navigator: 'readonly',
  location: 'readonly', AudioContext: 'readonly', MediaRecorder: 'readonly',
  FileReader: 'readonly', Blob: 'readonly', Uint8Array: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly',
  clearInterval: 'readonly', console: 'readonly',
};

export default [
  { ignores: ['node_modules/**', 'dist/**', 'sidecars/**', '.tts_cache/**', 'memory/**', 'Jarvis.app/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: nodeGlobals },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': 'off',
      'no-constant-condition': ['error', { checkLoops: false }],
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: { ...nodeGlobals, require: 'readonly', module: 'readonly' } },
    rules: { 'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }], 'no-empty': 'off' },
  },
  {
    files: ['public/**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: browserGlobals },
    rules: { 'no-unused-vars': 'warn', 'no-empty': 'off' },
  },
];
