import test from 'node:test';
import assert from 'node:assert/strict';
import { comTempoLimite, fetchComTempoLimite, TempoEsgotadoError } from '../src/services/tempoLimite.js';

test('comTempoLimite rejeita promessa que nunca termina', async () => {
  await assert.rejects(comTempoLimite(new Promise(() => {}), 20), TempoEsgotadoError);
});

test('comTempoLimite devolve o resultado quando chega a tempo', async () => {
  assert.equal(await comTempoLimite(Promise.resolve(7), 50), 7);
});

test('fetchComTempoLimite aborta requisição travada', async () => {
  const fetchTravado = (_u, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason)));
  await assert.rejects(fetchComTempoLimite(fetchTravado, 20)('x'), TempoEsgotadoError);
});

test('fetchComTempoLimite respeita o signal de quem chamou', async () => {
  const externo = new AbortController();
  const fetchTravado = (_u, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('abortado'))));
  const p = fetchComTempoLimite(fetchTravado, 5000)('x', { signal: externo.signal });
  externo.abort();
  await assert.rejects(p, /abortado/);
});
