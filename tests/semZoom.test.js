import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('viewport bloqueia o zoom de pinça', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const meta = html.match(/<meta name="viewport" content="([^"]+)"/)?.[1] ?? '';
  assert.match(meta, /user-scalable=no/);
  assert.match(meta, /maximum-scale=1\.0/);
});

test('CSS sem zoom é carregado pelo app', () => {
  const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/semZoom.css', import.meta.url), 'utf8');
  assert.match(main, /import '\.\/semZoom\.css'/);
  assert.match(css, /touch-action:\s*pan-x pan-y/);
});
