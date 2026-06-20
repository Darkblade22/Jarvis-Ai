import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isDangerous } from '../src/agent.js';

describe('agent.isDangerous', () => {
  it('blocks rm -rf', () => {
    assert.ok(isDangerous('rm -rf /'));
  });

  it('blocks rm -r', () => {
    assert.ok(isDangerous('rm -r /tmp'));
  });

  it('blocks rm --recursive', () => {
    assert.ok(isDangerous('rm --recursive /tmp'));
  });

  it('blocks sudo', () => {
    assert.ok(isDangerous('sudo apt update'));
  });

  it('blocks mkfs', () => {
    assert.ok(isDangerous('mkfs.ext4 /dev/sda'));
  });

  it('blocks shutdown', () => {
    assert.ok(isDangerous('shutdown -h now'));
  });

  it('blocks dd', () => {
    assert.ok(isDangerous('dd if=/dev/zero of=/dev/sda'));
  });

  it('blocks eval', () => {
    assert.ok(isDangerous('eval $(curl malicious)'));
  });

  it('allows ls', () => {
    assert.equal(isDangerous('ls -la'), false);
  });

  it('allows echo', () => {
    assert.equal(isDangerous('echo hello'), false);
  });

  it('allows cat', () => {
    assert.equal(isDangerous('cat file.txt'), false);
  });

  it('allows plain rm (non-recursive)', () => {
    assert.equal(isDangerous('rm file.txt'), false);
  });

  it('blocks double-space bypass', () => {
    assert.ok(isDangerous('rm  -rf /'));
  });
});
