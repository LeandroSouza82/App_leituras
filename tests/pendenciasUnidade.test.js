import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROTULO_AGUARDANDO, acoesDaPendencia, chaveDecisao, estadoDaPendencia, pendenciasVisiveis, tituloDaPendencia,
} from '../src/utils/pendenciasUnidade.js';
import { interpretarErroUcondo } from '../src/services/ucondoErrorInterpreter.js';

const rotulos = codigo => acoesDaPendencia(codigo).map(a => a.rotulo);

test('cada pendência mostra só os botões que o banco aceita', () => {
  assert.deepEqual(rotulos('LEITURA_EXISTENTE_DIVERGENTE'), ['Manter conciliado', 'Pular unidade']);
  assert.deepEqual(rotulos('FOTO_EXISTENTE'), ['Substituir no uCondo', 'Manter conciliado', 'Pular unidade']);
  assert.deepEqual(rotulos('ARQUIVO_AUSENTE'), ['Reenviar foto', 'Pular unidade']);
  assert.deepEqual(rotulos('SESSAO_EXPIRADA'), ['Reautenticar sessão']);
  assert.deepEqual(rotulos('CODIGO_NOVO'), []);
});

test('pendência aberta aparece como aguardando decisão, nunca como recusada', () => {
  const estado = estadoDaPendencia({ status: 'aberta' });
  assert.equal(estado.rotulo, ROTULO_AGUARDANDO);
  assert.equal(estado.botoes, true);
  assert.doesNotMatch(estado.rotulo, /recusad/i);
});

test('depois do clique os botões somem e fica esperando o robô', () => {
  const estado = estadoDaPendencia({ status: 'decidida', decisao: 'manter' });
  assert.equal(estado.botoes, false);
  assert.match(estado.rotulo, /Manter conciliado · aguardando o robô/);
});

test('o mesmo clique gera a mesma chave (o banco não duplica o comando)', () => {
  assert.equal(chaveDecisao('p1', 'substituir'), chaveDecisao('p1', 'substituir'));
  assert.notEqual(chaveDecisao('p1', 'substituir'), chaveDecisao('p1', 'manter'));
});

test('só pendências abertas ou decididas ficam na tela', () => {
  const lista = [{ id: 1, status: 'aberta' }, { id: 2, status: 'consumida' }, { id: 3, status: 'decidida' }, null];
  assert.deepEqual(pendenciasVisiveis(lista).map(p => p.id), [1, 3]);
  assert.equal(tituloDaPendencia({ unidade_nome: 'APTO-101' }), 'Unidade APTO-101');
  assert.equal(tituloDaPendencia({ unidade_nome: null }), 'Envio inteiro');
});

test('mensagens novas do robô viram textos claros no app', () => {
  const sessao = interpretarErroUcondo({
    mensagem: '[AUTOFAST:OPERADOR] SESSAO_EXPIRADA: o login no uCondo falhou por rede/tempo esgotado 4 vez(es)',
  });
  assert.equal(sessao.codigo, 'SESSAO_EXPIRADA');
  const troca = interpretarErroUcondo({
    mensagem: 'Substituição de consumos aguardando decisão: Substituição aguardando decisão do operador: ninguém respondeu em 60s e nada foi sobrescrito no uCondo.',
  });
  assert.equal(troca.codigo, 'SUBSTITUICAO_AGUARDANDO');
  assert.match(troca.titulo, /aguardando decisão/);
  assert.doesNotMatch(`${troca.titulo} ${troca.orientacao}`, /recusad/i);
});
