import test from 'node:test';
import assert from 'node:assert/strict';
import { casarFotosComLeituras, criarReenvioNuvem, caminhoDoFotoUrl, nomeLocalLimpo } from '../src/services/reenvioNuvemCore.js';

const URL = (c) => `https://x.supabase.co/storage/v1/object/public/fotos_leituras/${c}`;
const leituras = [
  { id: '1', condominio_nome: 'Solar da Pedra', data_leitura: '2026-10-09T15:00:00Z', foto_url: URL('leituras/aaa_AptoA-101_AGUA.jpg') },
  { id: '2', condominio_nome: 'Solar da Pedra', data_leitura: '2026-10-09T15:00:00Z', foto_url: URL('leituras/bbb_AptoA-101_GAS.jpg') },
  { id: '3', condominio_nome: 'Solar da Pedra', data_leitura: '2026-11-09T15:00:00Z', foto_url: URL('leituras/ccc_AptoA-101_AGUA.jpg') },
  { id: '4', condominio_nome: 'Outro', data_leitura: '2026-10-09T15:00:00Z', foto_url: URL('leituras/ddd_AptoA-101_AGUA.jpg') },
];

test('casa a foto do celular com a leitura do mesmo condomínio, mês e arquivo', () => {
  const r = casarFotosComLeituras({
    fotos: [{ name: '2_AptoA-101_AGUA.jpg' }, { name: 'AptoZ-999_AGUA.jpg' }],
    leituras, base: 'Solar_da_Pedra', mes: '2026-10',
  });
  assert.deepEqual(r.casadas.map(c => c.caminho), ['leituras/aaa_AptoA-101_AGUA.jpg']);
  assert.deepEqual(r.semLeitura, ['AptoZ-999_AGUA.jpg']);
  assert.equal(nomeLocalLimpo('3_AptoA-101_GAS.jpg'), 'AptoA-101_GAS.jpg');
  assert.equal(caminhoDoFotoUrl(URL('leituras/x%20y.jpg')), 'leituras/x y.jpg');
});

test('reenvia só o que saiu da nuvem, no mesmo caminho, e marca como restaurada', async () => {
  const enviados = [];
  let marcadas = null;
  const svc = criarReenvioNuvem({
    buscarLeituras: async () => leituras,
    statusRemovidas: async (caminhos) => new Set(caminhos.filter(c => c.includes('aaa'))),
    lerArquivo: async (p) => `base64:${p}`,
    enviarArquivo: async (caminho, dados) => enviados.push([caminho, dados]),
    marcarRestauradas: async (c) => { marcadas = c; return c.length; },
  });
  const r = await svc.reenviarLote({
    pathFisico: 'Solar_da_Pedra_2026-10_e750e8e5-1a2b-4c3d-8e9f-0a1b2c3d4e5f', arquivo: true, mesArquivado: '2026-10',
    arquivos: [{ name: 'AptoA-101_AGUA.jpg', path: 'Backups/S/AptoA-101_AGUA.jpg' }, { name: 'AptoA-101_GAS.jpg', path: 'Backups/S/AptoA-101_GAS.jpg' }],
  });
  assert.deepEqual(enviados, [['leituras/aaa_AptoA-101_AGUA.jpg', 'base64:Backups/S/AptoA-101_AGUA.jpg']]);
  assert.deepEqual(marcadas, ['leituras/aaa_AptoA-101_AGUA.jpg']);
  assert.equal(r.reenviadas, 1);
  assert.equal(r.jaNaNuvem, 1);
});

test('busca só o condomínio e o mês exato do lote; sem achar pelo nome, tenta o mês inteiro', async () => {
  const chamadas = [];
  const doSolar = { id: '9', condominio_nome: 'Solar da Pedra', data_leitura: '2026-10-09T21:01:26Z', foto_url: URL('leituras/0047a80f_AptoUnico-0504_GAS.jpg') };
  const svc = (porNome) => criarReenvioNuvem({
    buscarLeituras: async (args) => { chamadas.push(args); return args.condominioNome ? porNome : [doSolar]; },
    statusRemovidas: async (c) => new Set(c),
    lerArquivo: async () => 'x',
    enviarArquivo: async () => {},
    marcarRestauradas: async (c) => c.length,
  });
  const lote = {
    nome: 'Solar da Pedra', base: 'Solar_da_Pedra', arquivo: true, mesArquivado: '2026-10',
    pathFisico: 'Solar_da_Pedra_2026-10_e750e8e5-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
    arquivos: [{ name: 'AptoUnico-0504_GAS.jpg', path: 'Backups/x/AptoUnico-0504_GAS.jpg' }],
  };
  const r1 = await svc([doSolar]).reenviarLote(lote);
  assert.equal(r1.reenviadas, 1);
  assert.deepEqual(chamadas[0], { inicio: '2026-10-01T03:00:00.000Z', fim: '2026-11-01T03:00:00.000Z', condominioNome: 'Solar da Pedra' });
  assert.equal(chamadas.length, 1);
  chamadas.length = 0;
  const r2 = await svc([]).reenviarLote(lote);
  assert.equal(r2.reenviadas, 1);
  assert.equal(chamadas.length, 2);
  assert.equal(chamadas[1].condominioNome, undefined);
});
