import test from 'node:test';
import assert from 'node:assert/strict';
import {
  interpretarPastaLote, resolverNomeCondominio, agruparFotosPorMes, ordenarLotes,
  filtrarLotes, unidadeDoArquivo, normalizarMtime, rotuloMesCurto, gruposDoLote, contarServicos, plural, agruparFotosOnline, mesBrasilia,
} from '../src/utils/lotesOfflineUtils.js';

test('pasta da virada mensal vira nome + mês, sem mostrar o uuid', () => {
  // Formato real criado por cicloMensalService.criarArquivoCiclo
  const real = interpretarPastaLote('Solar_da_Pedra_2026-10_e750e8e5-1a2b-4c3d-8e9f-0a1b2c3d4e5f');
  assert.deepEqual(real, { base: 'Solar_da_Pedra', arquivo: true, mesArquivado: '2026-10' });
  assert.equal(interpretarPastaLote('Solar_da_Pedra_2026-10_E750E8E5-1A2B-4C3D-8E9F-0A1B2C3D4E5F').arquivo, true);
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

test('lote arquivado agrupa pelo mês do ciclo, não pela data da cópia', () => {
  const copia = new Date(2026, 10, 1, 4, 14).getTime(); // virada copiou tudo em 01/11 04:14
  const g = gruposDoLote({ arquivo: true, mesArquivado: '2026-10', arquivos: [{ name: 'a', mtime: copia }, { name: 'b', mtime: copia }] });
  assert.equal(g.length, 1);
  assert.equal(g[0].rotulo, 'Outubro de 2026 (arquivado)');
  assert.equal(g[0].fotos.length, 2);
  assert.equal(gruposDoLote({ arquivo: false, arquivos: [{ name: 'a', mtime: copia }] })[0].rotulo, 'Novembro de 2026');
});

test('conta fotos por serviço pelo nome do arquivo e pluraliza', () => {
  const c = contarServicos([{ name: 'Apto101_AGUA.jpg' }, { name: '3_Apto101_AGUA.jpg' }, { name: 'Apto102_GAS.jpg' }, { name: 'Apto103_ENERGIA.jpeg' }, { name: 'x.png' }]);
  assert.deepEqual(c, { agua: 2, gas: 1, energia: 1 });
  assert.equal(plural(1, 'foto', 'fotos'), '1 foto');
  assert.equal(plural(24, 'foto', 'fotos'), '24 fotos');
});

test('Busca Online agrupa por condomínio + mês (Brasília), com contagens, mês mais recente primeiro', () => {
  const g = agruparFotosOnline([
    { condominio_nome: 'Solar da Pedra', data_leitura: '2026-12-03T15:00:00Z', servico: 'AGUA' },
    { condominio_nome: 'Solar da Pedra', data_leitura: '2026-11-10T15:00:00Z', servico: 'GAS', enviadaUcondo: true },
    { condominio_nome: 'Solar da Pedra', data_leitura: '2026-11-10T15:00:00Z', servico: 'AGUA', enviadaUcondo: true },
    // 01/12 01:00 UTC ainda é 30/11 em Brasília
    { condominio_nome: 'Solar da Pedra', data_leitura: '2026-12-01T01:00:00Z', servico: 'AGUA', isPending: true },
  ]);
  assert.deepEqual(g.map(x => [x.mes, x.arquivos.length]), [['2026-12', 1], ['2026-11', 3]]);
  assert.deepEqual(g[1].stats, { agua: 2, gas: 1, energia: 0, enviadas: 2, pendentes: 1 });
  assert.equal(mesBrasilia('2026-11-01T02:59:00Z'), '2026-10');
});

test('envio confirmado no uCondo conta mesmo com a foto ainda na nuvem', async () => {
  const { marcarConfirmadasUcondo, agruparFotosOnline } = await import('../src/utils/lotesOfflineUtils.js');
  const itens = [
    { condominio_id: 1, condominio_nome: 'Solar da Pedra', servico: 'agua', data_leitura: '2026-10-09T13:00:00Z' },
    { condominio_id: 1, condominio_nome: 'Solar da Pedra', servico: 'gas', data_leitura: '2026-10-09T13:00:00Z' },
    { condominio_id: 1, condominio_nome: 'Solar da Pedra', servico: 'agua', data_leitura: '2026-12-03T13:00:00Z' },
    { condominio_id: 1, condominio_nome: 'Solar da Pedra', servico: 'agua', data_leitura: '2026-12-05T13:00:00Z' },
    { condominio_id: 1, condominio_nome: 'Solar da Pedra', servico: 'gas', data_leitura: '2026-11-10T13:00:00Z', enviadaUcondo: true },
  ];
  marcarConfirmadasUcondo(itens, [
    { condominio_nome: 'SOLAR DA PEDRA', servico: 'AGUA', mes: '2026-10', confirmado_em: '2026-10-10T08:43:03Z' },
    { condominio_nome: 'Solar da Pedra', servico: 'GAS', mes: '2026-10', confirmado_em: '2026-10-10T16:07:22Z' },
    { condominio_nome: 'Solar da Pedra', servico: 'AGUA', mes: '2026-12', confirmado_em: '2026-12-03T21:15:51Z' },
  ]);
  const [dez, nov, out] = agruparFotosOnline(itens);
  assert.equal(out.stats.enviadas, 2);
  assert.equal(nov.stats.enviadas, 1);
  assert.equal(dez.stats.enviadas, 1, 'a leitura de 05/12 é posterior ao envio e não conta');
});
