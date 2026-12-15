import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pedidosLocaisPendentes, classificarEnvios, agruparPorMes, dataEventoHistorico, rotuloMes, rotuloServicos,
  tempoRelativo, tituloEtapa, resumoHistorico, contarHistorico, FALHA_RECENTE_MS,
} from '../src/utils/enviosUcondoApresentacao.js';

const AGORA = Date.parse('2026-12-09T23:15:00Z');
const card = (extra = {}) => ({ id: Math.random().toString(36), remoto: true, completo: false, falhou: false,
  etapa: 'Enviando e conferindo fotos', periodo: '2026-12', servicos: ['AGUA'], total: 106,
  leituras: 106, fotos: 37, semFoto: 4, foraGrade: 0, atualizadoEm: '2026-12-09T23:14:00Z', ...extra });

test('pedido local antigo já recebido pelo servidor não volta como em andamento', () => {
  const locais = [
    { id: 'l1', serverId: 'r1' },        // está entre os remotos: vira card remoto
    { id: 'l2', serverId: 'antigo' },     // fora dos 40 mais recentes: já recebido
    { id: 'l3' },                         // ainda subindo do celular
  ];
  const remotos = new Set(['r1']);
  assert.deepEqual(pedidosLocaisPendentes(locais, remotos, true).map(p => p.id), ['l3']);
  // Antes da primeira consulta ao servidor, nada é escondido.
  assert.deepEqual(pedidosLocaisPendentes(locais, remotos, false).map(p => p.id), ['l2', 'l3']);
});

test('abas: andamento em Agora, fila em Na fila, concluídos no histórico', () => {
  const andando = card();
  const naFila = card({ etapa: 'Na fila do servidor', leituras: 0, fotos: 0 });
  const local = card({ remoto: false, etapa: 'Sincronizando com o servidor' });
  const pronto = card({ completo: true, etapa: 'Concluído no uCondo' });
  const abas = classificarEnvios([andando, naFila, local, pronto], AGORA);
  assert.deepEqual(abas.agora, [andando]);
  assert.deepEqual(abas.fila, [naFila, local]);
  assert.deepEqual(abas.historico, [pronto]);
});

test('falha recente aparece em Agora e no histórico; antiga só no histórico', () => {
  const recente = card({ falhou: true });
  const antiga = card({ falhou: true, periodo: '2026-11',
    atualizadoEm: new Date(AGORA - FALHA_RECENTE_MS - 1000).toISOString() });
  const abas = classificarEnvios([recente, antiga], AGORA);
  assert.deepEqual(abas.agora, [recente]);
  assert.deepEqual(abas.historico, [recente, antiga]);
  assert.deepEqual(contarHistorico(abas.historico), { concluidos: 0, falhas: 2 });
});

test('histórico agrupado por mês, do mais recente para o mais antigo', () => {
  const grupos = agruparPorMes([card({ periodo: '2026-11' }), card({ periodo: '2027-01' }), card()]);
  assert.deepEqual(grupos.map(g => g.rotulo), ['Janeiro de 2027', 'Dezembro de 2026', 'Novembro de 2026']);
  assert.equal(rotuloMes('xx'), 'Sem mês');
});

test('histórico lista primeiro quem terminou por último, mesmo se o pedido foi criado antes', () => {
  const ilha = card({ id: 'ilha', completo: true, finalizadoEm: '2026-12-02T18:00:00Z',
    criadoEm: '2026-12-02T14:00:00Z' });
  const vivaldi = card({ id: 'vivaldi', completo: true, finalizadoEm: '2026-12-15T17:38:43Z',
    criadoEm: '2026-12-01T14:00:00Z' });
  const leParque = card({ id: 'le-parque', completo: true, finalizadoEm: '2026-12-14T18:00:00Z' });
  const legado = card({ id: 'legado', falhou: true, finalizadoEm: 'inválida',
    atualizadoEm: '2026-12-10T22:00:00Z' });
  const origem = [ilha, vivaldi, leParque, legado];

  assert.deepEqual(agruparPorMes(origem)[0].itens.map(item => item.id),
    ['vivaldi', 'le-parque', 'legado', 'ilha']);
  assert.equal(dataEventoHistorico(vivaldi), vivaldi.finalizadoEm);
  assert.equal(dataEventoHistorico(legado), legado.atualizadoEm);
  assert.equal(origem[0], ilha);
});

test('textos amigáveis', () => {
  assert.equal(rotuloServicos(['AGUA', 'GAS']), 'Água e gás');
  assert.equal(rotuloServicos(['GAS']), 'Gás');
  assert.equal(tituloEtapa(card()), 'Enviando as fotos');
  assert.equal(tituloEtapa(card({ falhou: true })), 'Envio pausado');
  assert.equal(tituloEtapa(card({ completo: true })), 'Tudo lançado no uCondo');
  assert.equal(resumoHistorico(card({ falhou: true, fotos: 34 })), 'Pausado na foto 35 de 102');
  assert.equal(resumoHistorico(card({ completo: true, servicos: ['AGUA', 'GAS'], leituras: 48, fotos: 96 })),
    'Água e gás · 48 leituras · 96 fotos');
});

test('tempo relativo', () => {
  assert.equal(tempoRelativo('2026-12-09T23:14:40Z', AGORA), 'agora mesmo');
  assert.equal(tempoRelativo('2026-12-09T23:12:00Z', AGORA), 'há 3 min');
  assert.equal(tempoRelativo('', AGORA), '');
  assert.match(tempoRelativo('2026-12-09T18:40:00Z', AGORA), /^hoje, \d{2}:\d{2}$/);
  assert.match(tempoRelativo('2026-12-01T12:00:00Z', AGORA), /^1 dez, \d{2}:\d{2}$/);
});
