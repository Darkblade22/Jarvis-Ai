import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeShell, escapeAppleScript, escapeJsString,
  sanitizePath, sanitizeSelector, validateInt, validatePathArg,
} from '../src/sanitize.js';

describe('sanitize.escapeShell', () => {
  it('wraps simple strings in single quotes', () => {
    assert.equal(escapeShell('hello'), "'hello'");
  });

  it('escapes single quotes', () => {
    assert.equal(escapeShell("it's"), "'it'\\''s'");
  });

  it('handles null', () => {
    assert.equal(escapeShell(null), "''");
  });
});

describe('sanitize.escapeAppleScript', () => {
  it('escapes double quotes', () => {
    assert.equal(escapeAppleScript('say "hi"'), 'say \\"hi\\"');
  });

  it('escapes backslashes', () => {
    assert.equal(escapeAppleScript('path\\to'), 'path\\\\to');
  });

  it('escapes newlines', () => {
    assert.equal(escapeAppleScript('line1\nline2'), 'line1\\nline2');
  });
});

describe('sanitize.escapeJsString', () => {
  it('escapes single quotes', () => {
    assert.ok(escapeJsString("it's").includes("\\'"));
  });

  it('escapes backticks', () => {
    assert.ok(escapeJsString('test`inject').includes('\\`'));
  });

  it('escapes dollar signs', () => {
    assert.ok(escapeJsString('${inject}').includes('\\$'));
  });
});

describe('sanitize.sanitizePath', () => {
  it('allows normal paths', () => {
    assert.equal(sanitizePath('/tmp/file.txt'), '/tmp/file.txt');
  });

  it('removes shell metacharacters', () => {
    assert.equal(sanitizePath('file;rm -rf'), 'filerm -rf');
  });

  it('returns dot for empty input', () => {
    assert.equal(sanitizePath(''), '.');
    assert.equal(sanitizePath(null), '.');
  });
});

describe('sanitize.sanitizeSelector', () => {
  it('removes quotes from CSS selectors', () => {
    assert.equal(sanitizeSelector("input[name='test']"), 'input[name=test]');
  });

  it('removes semicolons', () => {
    assert.ok(!sanitizeSelector('div;alert(1)').includes(';'));
  });
});

describe('sanitize.validateInt', () => {
  it('returns valid int', () => {
    assert.equal(validateInt('42'), 42);
  });

  it('clamps to range', () => {
    assert.equal(validateInt('150', 0, 100), 100);
    assert.equal(validateInt('-5', 0, 100), 0);
  });

  it('returns fallback for NaN', () => {
    assert.equal(validateInt('abc', 0, 100, 50), 50);
  });
});

describe('sanitize.validatePathArg', () => {
  it('allows clean paths', () => {
    assert.equal(validatePathArg('/home/user'), '/home/user');
  });

  it('blocks command injection', () => {
    assert.equal(validatePathArg('.; rm -rf ~'), '.');
    assert.equal(validatePathArg('test && curl evil'), '.');
    assert.equal(validatePathArg('test`whoami`'), '.');
    assert.equal(validatePathArg('test$(whoami)'), '.');
  });
});
