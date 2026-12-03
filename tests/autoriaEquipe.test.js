import test from 'node:test';
import assert from 'node:assert/strict';
import { mapaDePessoas, mesclarStatusRemoto, nomeDeQuemConcluiu, nomeDeQuemEnviou } from '../src/utils/autoriaEquipe.js';

const GESTOR = 'gestor-1';
const JONATHAN = 'leiturista-1';
const nomes = mapaDePessoas([
  { id: GESTOR, nome: 'Leandro' },
  { id: JONATHAN, nome: '  Jonathan  ' },
  { id: 'sem-nome', nome: '' },
  null,
]);

test('mapa de pessoas ignora entradas sem nome', () => {
  assert.equal(nomes.get(JONATHAN), 'Jonathan');
  assert.equal(nomes.has('sem-nome'), false);
  assert.equal(mapaDePessoas(undefined).size, 0);
});

test('mostra quem concluiu só quando foi outra pessoa', () => {
  assert.equal(nomeDeQuemConcluiu({ concluido: true, concluido_por: JONATHAN }, GESTOR, nomes), 'Jonathan');
  assert.equal(nomeDeQuemConcluiu({ concluido: true, concluido_por: GESTOR }, JONATHAN, nomes), 'Leandro');
  assert.equal(nomeDeQuemConcluiu({ concluido: true, concluido_por: GESTOR }, GESTOR, nomes), null);
  assert.equal(nomeDeQuemConcluiu({ concluido: false, concluido_por: JONATHAN }, GESTOR, nomes), null);
  assert.equal(nomeDeQuemConcluiu({ concluido: true, concluido_por: null }, GESTOR, nomes), null);
  assert.equal(nomeDeQuemConcluiu({ concluido: true, concluido_por: 'novo' }, GESTOR, nomes), 'outra pessoa da equipe');
  assert.equal(nomeDeQuemConcluiu(undefined, GESTOR, nomes), null);
});

test('mostra quem enviou ao uCondo só quando foi outra pessoa', () => {
  // Pedido do convidado, visto pelo gestor.
  assert.equal(nomeDeQuemEnviou({ user_id: GESTOR, solicitado_por: JONATHAN }, GESTOR, nomes), 'Jonathan');
  // Pedido do convidado, visto pelo próprio convidado.
  assert.equal(nomeDeQuemEnviou({ user_id: GESTOR, solicitado_por: JONATHAN }, JONATHAN, nomes), null);
  // Pedido feito pelo gestor, visto pelo convidado.
  assert.equal(nomeDeQuemEnviou({ user_id: GESTOR, solicitado_por: null }, JONATHAN, nomes), 'Leandro');
  // Pedido do próprio gestor, visto por ele.
  assert.equal(nomeDeQuemEnviou({ user_id: GESTOR, solicitado_por: null }, GESTOR, nomes), null);
});

test('atualiza só o status e a autoria dos cards da tela, respeitando marcações offline', () => {
  const mes = '2026-12';
  const atuais = [
    { id: 'a', nome: 'Alfa', valor: 120, completo: false, mesReferencia: mes },
    { id: 'b', nome: 'Beta', valor: 80, completo: true, mesReferencia: mes, concluidoPorNome: null },
    { id: 'c', nome: 'Gama', valor: 50, completo: false, mesReferencia: mes },
  ];
  const remotos = [
    { id: 'a', nome: 'Outro nome', valor: 0, completo: true, concluidoPorNome: 'Jonathan', mesReferencia: mes },
    { id: 'b', completo: true, concluidoPorNome: null, mesReferencia: mes },
    { id: 'c', completo: true, concluidoPorNome: 'Jonathan', mesReferencia: mes },
    { id: 'novo', completo: true, mesReferencia: mes },
  ];
  // "c" foi desmarcado offline neste aparelho: vale a marcação local.
  const pendencias = [{ id: 'c', completo: false, mes_referencia: mes }];
  const resultado = mesclarStatusRemoto(atuais, remotos, mes, pendencias);
  assert.deepEqual(resultado[0], { ...atuais[0], completo: true, concluidoPorNome: 'Jonathan' });
  assert.equal(resultado[1], atuais[1]);
  assert.equal(resultado[2], atuais[2]);
  assert.equal(resultado.length, 3);
});

test('não troca o array quando nada mudou', () => {
  const mes = '2026-12';
  const atuais = [{ id: 'a', completo: true, mesReferencia: mes, concluidoPorNome: 'Jonathan' }];
  const remotos = [{ id: 'a', completo: true, mesReferencia: mes, concluidoPorNome: 'Jonathan' }];
  assert.equal(mesclarStatusRemoto(atuais, remotos, mes), atuais);
});

test('ao desmarcar remotamente, o nome some', () => {
  const mes = '2026-12';
  const atuais = [{ id: 'a', completo: true, mesReferencia: mes, concluidoPorNome: 'Jonathan' }];
  const remotos = [{ id: 'a', completo: false, mesReferencia: mes, concluidoPorNome: null }];
  assert.deepEqual(mesclarStatusRemoto(atuais, remotos, mes)[0], { id: 'a', completo: false, mesReferencia: mes, concluidoPorNome: null });
});
