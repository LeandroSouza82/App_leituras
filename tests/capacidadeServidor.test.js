import test from 'node:test';
import assert from 'node:assert/strict';
import { avaliarCapacidade, nivelDoUso } from '../src/utils/capacidadeServidor.js';

const MB = 1024 * 1024;

test('nível do uso: verde abaixo de 70, amarelo até 90, vermelho acima', () => {
  assert.equal(nivelDoUso(0), 'ok');
  assert.equal(nivelDoUso(69.9), 'ok');
  assert.equal(nivelDoUso(70), 'atencao');
  assert.equal(nivelDoUso(89.9), 'atencao');
  assert.equal(nivelDoUso(90), 'critico');
});

test('avalia os números reais de hoje como tudo certo', () => {
  const a = avaliarCapacidade({
    storage_bytes: 227841503, storage_limite: 1024 * MB, banco_bytes: 35237011, banco_limite: 500 * MB,
    fotos_na_nuvem: 668, fotos_aguardando_envio: 44, sem_envio_15_dias: [],
  });
  assert.equal(a.fotos.pct, 21.2);
  assert.equal(a.banco.pct, 6.7);
  assert.equal(a.piorNivel, 'ok');
  assert.equal(a.precisaAtencao, false);
});

test('pior nível vence e pendência de 15 dias pede atenção', () => {
  const a = avaliarCapacidade({ storage_bytes: 950 * MB, storage_limite: 1024 * MB, banco_bytes: 400 * MB, banco_limite: 500 * MB });
  assert.equal(a.fotos.nivel, 'critico');
  assert.equal(a.banco.nivel, 'atencao');
  assert.equal(a.piorNivel, 'critico');
  const b = avaliarCapacidade({ storage_bytes: 1, storage_limite: 10, sem_envio_15_dias: [{ condominio: 'X', servico: 'GAS', mes: '2026-11', fotos: 3 }] });
  assert.equal(b.piorNivel, 'ok');
  assert.equal(b.precisaAtencao, true);
});

test('acima do limite fica em 100% e dados vazios não quebram', () => {
  assert.equal(avaliarCapacidade({ storage_bytes: 2000, storage_limite: 1000 }).fotos.pct, 100);
  const v = avaliarCapacidade(null);
  assert.equal(v.fotos.pct, 0);
  assert.deepEqual(v.semEnvio, []);
});
