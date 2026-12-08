import test from 'node:test';
import assert from 'node:assert/strict';
import { mesSeguinte, mesLancamentoUcondo, rotuloMes, mesesAdianteDoCampo } from '../src/utils/mesUcondo.js';

test('mês seguinte vira o ano em dezembro', () => {
  assert.equal(mesSeguinte('2026-12'), '2027-01');
  assert.equal(mesSeguinte('2026-05'), '2026-06');
  assert.equal(mesSeguinte('2026-13'), null);
  assert.equal(mesSeguinte(undefined), null);
});

test('lançamento segue a regra do condomínio', () => {
  assert.equal(mesLancamentoUcondo('2026-12', true), '2027-01');
  assert.equal(mesLancamentoUcondo('2026-12', false), '2026-12');
  assert.equal(mesLancamentoUcondo('dez', false), null);
});

test('rótulo e valor salvo', () => {
  assert.equal(rotuloMes('2027-01'), 'Janeiro/2027');
  assert.equal(rotuloMes('2026-12'), 'Dezembro/2026');
  assert.equal(rotuloMes(''), '');
  assert.equal(mesesAdianteDoCampo(true), 1);
  assert.equal(mesesAdianteDoCampo(false), 0);
});
