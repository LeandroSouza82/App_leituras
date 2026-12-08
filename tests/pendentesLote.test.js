import test from 'node:test';
import assert from 'node:assert/strict';
import { recontarPendentes, agruparChamadas } from '../src/utils/pendentesLote.js';

const pertence = (item, arquivo) => item.photoPath === arquivo.path;
const foto = (n, isPending = false) => ({ name: `Apto${n}_AGUA.jpg`, path: `Backups/Selenita/Apto${n}_AGUA.jpg`, isPending });
const lote = (nome, arquivos) => ({ nome, pathFisico: nome, arquivos, pendentes: arquivos.filter((a) => a.isPending).length });

test('foto que saiu da fila deixa de contar como pendente', () => {
  const lotes = [lote('Selenita', [foto(101, true), foto(102, true), foto(103, true)])];
  const fila = [{ photoPath: 'Backups/Selenita/Apto102_AGUA.jpg' }, { photoPath: 'Backups/Selenita/Apto103_AGUA.jpg' }];
  const [selenita] = recontarPendentes(lotes, fila, pertence);
  assert.equal(selenita.pendentes, 2);
  assert.equal(selenita.arquivos[0].isPending, false);
  assert.equal(selenita.arquivos[1].isPending, true);
  assert.equal(selenita.recemEnviado, false);
});

test('lote que zera ganha o selo de tudo enviado', () => {
  const lotes = [lote('Selenita', [foto(101, true)])];
  const [selenita] = recontarPendentes(lotes, [], pertence);
  assert.equal(selenita.pendentes, 0);
  assert.equal(selenita.recemEnviado, true);
  // Próxima recontagem sem mudança mantém o selo e a mesma referência.
  const lotes2 = recontarPendentes([selenita], [], pertence);
  assert.equal(lotes2[0], selenita);
});

test('nova foto pendente tira o selo de tudo enviado', () => {
  const enviado = { ...lote('Selenita', [foto(101)]), recemEnviado: true };
  const [selenita] = recontarPendentes([enviado], [{ photoPath: 'Backups/Selenita/Apto101_AGUA.jpg' }], pertence);
  assert.equal(selenita.pendentes, 1);
  assert.equal(selenita.recemEnviado, false);
});

test('sem mudança devolve a mesma lista (não redesenha a tela)', () => {
  const lotes = [lote('Selenita', [foto(101, true), foto(102)]), lote('Verona Palhoça', [foto(1)])];
  const fila = [{ photoPath: 'Backups/Selenita/Apto101_AGUA.jpg' }];
  assert.equal(recontarPendentes(lotes, fila, pertence), lotes);
});

test('só o lote alterado é recriado', () => {
  const verona = lote('Verona Palhoça', [{ name: 'a.jpg', path: 'Backups/Verona/a.jpg', isPending: false }]);
  const lotes = [lote('Selenita', [foto(101, true)]), verona];
  const proximos = recontarPendentes(lotes, [], pertence);
  assert.notEqual(proximos[0], lotes[0]);
  assert.equal(proximos[1], verona);
});

test('entradas inválidas não quebram', () => {
  assert.equal(recontarPendentes(null, [], pertence), null);
  const lotes = [{ nome: 'Vazio', pendentes: 0 }];
  assert.equal(recontarPendentes(lotes, null, pertence), lotes);
});

test('vários avisos seguidos viram uma recontagem só', () => {
  let chamadas = 0;
  const pendentes = [];
  const timers = { set: (fn) => { pendentes.push(fn); return pendentes.length; }, clear: () => { pendentes.length = 0; } };
  const agendar = agruparChamadas(() => { chamadas++; }, 300, timers);
  agendar(); agendar(); agendar();
  assert.equal(pendentes.length, 1);
  pendentes.shift()();
  assert.equal(chamadas, 1);
  agendar();
  agendar.cancelar();
  assert.equal(pendentes.length, 0);
});

test('recarga do disco mantém o selo só de quem continua sem pendentes', async () => {
  const { manterSeloEnviado } = await import('../src/utils/pendentesLote.js');
  const antes = [{ pathFisico: 'Selenita', pendentes: 0, recemEnviado: true }, { pathFisico: 'Verona', pendentes: 0, recemEnviado: true }];
  const depois = manterSeloEnviado(antes, [{ pathFisico: 'Selenita', pendentes: 0 }, { pathFisico: 'Verona', pendentes: 2 }, { pathFisico: 'Khiva', pendentes: 0 }]);
  assert.equal(depois[0].recemEnviado, true);
  assert.equal(depois[1].recemEnviado, undefined);
  assert.equal(depois[2].recemEnviado, undefined);
  assert.equal(manterSeloEnviado([], depois), depois);
});
