import test from 'node:test';
import assert from 'node:assert/strict';
import {
  interpretarPastaLote, resolverNomeCondominio, agruparFotosPorMes, ordenarLotes,
  filtrarLotes, unidadeDoArquivo, normalizarMtime, rotuloMesCurto,
} from '../src/utils/lotesOfflineUtils.js';

test('pasta da virada mensal vira nome + mês, sem mostrar o uuid', () => {
  const r = interpretarPastaLote('Classic_2026_11_3f2a9c1e_4b5d_4c6e_9f00_1a2b3c4d5e6f');
  assert.deepEqual(r, { base: 'Classic', arquivo: true, mesArquivado: '2026-11' });
  assert.equal(rotuloMesCurto(r.mesArquivado), 'nov/2026');
  assert.equal(interpretarPastaLote('Sao_Bento').arquivo, false);
});

test('nome com acento é resolvido pelo cadastro', () => {
  const db = [{ nome: 'Rogério Loch' }, { nome: 'São Bento' }];
  assert.equal(resolverNomeCondominio('Rog_rio_Loch', db), 'Rogério Loch');
  assert.equal(resolverNomeCondominio('S_o_Bento', db), 'São Bento');
  assert.equal(resolverNomeCondominio('Solar_da_Pedra', []), 'Solar da Pedra');
});

test('fotos agrupadas por mês, mais recente primeiro', () => {
  const g = agruparFotosPorMes([
    { name: 'a', mtime: new Date(2026, 10, 5).getTime() },
    { name: 'b', mtime: new Date(2026, 11, 3).getTime() },
    { name: 'c', mtime: null },
  ]);
  assert.deepEqual(g.map(x => x.chave), ['2026-12', '2026-11', 'sem-data']);
  assert.equal(g[0].rotulo, 'Dezembro de 2026');
});

test('lotes atuais por recência, arquivos no fim', () => {
  const l = ordenarLotes([
    { nome: 'Velho', arquivo: false, ultimaFoto: 1 },
    { nome: 'Arq', arquivo: true, mesArquivado: '2026-11' },
    { nome: 'Classic', arquivo: false, ultimaFoto: 10 },
  ]);
  assert.deepEqual(l.map(x => x.nome), ['Classic', 'Velho', 'Arq']);
});

test('busca ignora acento e unidade sai do nome do arquivo', () => {
  assert.equal(filtrarLotes([{ nome: 'Rogério Loch' }], 'rogerio').length, 1);
  assert.equal(unidadeDoArquivo('Apto101_AGUA.jpg'), '101');
  assert.equal(unidadeDoArquivo('3_Apto202B_GAS.jpg'), '202B');
  assert.equal(normalizarMtime(1700000000), 1700000000000);
});
