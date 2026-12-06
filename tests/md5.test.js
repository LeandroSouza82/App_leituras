import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { md5DeBytes } from '../src/services/md5.js';

test('MD5 igual ao do Node em tamanhos de borda e de foto real', () => {
  for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 120, 1000, 267799]) {
    const b = randomBytes(n);
    assert.equal(md5DeBytes(b), createHash('md5').update(b).digest('hex'));
  }
});
