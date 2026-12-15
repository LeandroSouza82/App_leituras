import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnosticarErrosUcondo, interpretarErroUcondo } from '../src/services/ucondoErrorInterpreter.js';
import { classificarEnvios, envioAwsEmExecucao, motivoEsperaUcondo, rotuloServidorUcondo } from '../src/utils/enviosUcondoApresentacao.js';
import { leiturasParaMes } from '../src/utils/mesLeituras.js';

const rejeicao = { trabalhoId: 'fixture-amostra-gas', versaoManifesto: 'sha-fixture', servico: 'GAS',
  mensagem: 'Relatório uCondo: Linha 21: Consumo apurado é inválido (-0.0080).' };
const bloqueio = { mensagem: 'Existe uma importação anterior sem confirmação. Confira o resultado no uCondo antes de repetir.' };
const exportacao = {
  trabalhoId: rejeicao.trabalhoId, versaoManifesto: rejeicao.versaoManifesto, numeracao: 'relatorio-ucondo',
  linhas: [{ linha: 2, unidade: '1-101' }, { linha: 21, unidade: '7-305', bloco: '7', apartamento: '305', leitura: '510,7100' }],
};

test('AmostraGas: linha comprovada identifica 7-305 e explicita a origem estimada da leitura anterior', () => {
  const d = interpretarErroUcondo(rejeicao, exportacao);
  assert.equal(d.codigo, 'CONSUMO_NEGATIVO');
  assert.equal(d.unidade, '7-305');
  assert.equal(d.bloco, '7');
  assert.equal(d.consumo, -0.008);
  assert.equal(d.leituraEnviada, 510.7100);
  assert.equal(d.leituraAnterior, 510.7180);
  assert.equal(d.leituraAnteriorEstimada, true);
});

test('AmostraGas: outro manifesto, numeração desconhecida ou linha ambígua não identificam apartamento', () => {
  for (const mapa of [undefined, { ...exportacao, versaoManifesto: 'outra' },
    { ...exportacao, numeracao: 'xlsx' }, { ...exportacao, linhas: [...exportacao.linhas, exportacao.linhas[1]] }]) {
    const d = interpretarErroUcondo(rejeicao, mapa);
    assert.equal(d.linha, 21);
    assert.equal(d.unidade, null);
    assert.equal(d.leituraAnterior, null);
  }
});

test('AmostraGas: a causa original permanece disponível depois do bloqueio de importação', () => {
  const d = diagnosticarErrosUcondo({ eventos: [rejeicao, bloqueio], ultimo: bloqueio, exportacao });
  assert.equal(d.original.codigo, 'CONSUMO_NEGATIVO');
  assert.equal(d.atual.codigo, 'IMPORTACAO_INCERTA');
  assert.deepEqual(d.erros.map(e => e.codigo), ['CONSUMO_NEGATIVO', 'IMPORTACAO_INCERTA']);
  assert.equal(d.exigeConferencia, true);
});

for (const [codigo, mensagem] of [
  ['DESCONHECIDO', 'Falha inesperada.'],
  ['FOTO_NAO_LOCALIZADA', 'Foto não localizada.'],
  ['CONEXAO', 'Falha de conexão.'],
  ['CAPTCHA', 'Aguardando verificação humana (CAPTCHA).'],
  ['COMPETENCIA_JA_LANCADA', 'Competência já lançada.'],
  ['CHECKPOINT_DIVERGENTE', 'Checkpoint divergente.'],
]) {
  test('categoriza ' + codigo, () => assert.equal(interpretarErroUcondo({ mensagem }).codigo, codigo));
}

test('detalhe técnico esconde caminhos, urls e dados de autenticação', () => {
  const d = interpretarErroUcondo({ mensagem: 'Falha de conexão. https://privado.exemplo/u?x=123 C:\\dados\\arquivo.json token=abc' });
  assert.doesNotMatch(d.original, /privado|arquivo\.json|token=abc/);
});

test('fila usa o mesmo estado observado sem inventar posições ou dados de outro cliente', () => {
  const amostraAgua = { nome: 'Condomínio de teste', ativo: true, destinoExecucao: 'aws', etapa: 'Enviando e conferindo fotos' };
  const desktop = { ...amostraAgua, nome: 'Trabalho no desktop', destinoExecucao: 'desktop' };
  const servidor = { estado: 'ocupado' };
  assert.equal(envioAwsEmExecucao([amostraAgua, desktop], servidor), amostraAgua);
  assert.equal(envioAwsEmExecucao([desktop], servidor), null);
  assert.match(motivoEsperaUcondo(amostraAgua, servidor, 'aws'), /Condomínio de teste/);
  assert.doesNotMatch(motivoEsperaUcondo(amostraAgua, servidor, 'desktop'), /Condomínio de teste/);
  assert.equal(motivoEsperaUcondo(null, { estado: 'ocupado', ocupado_sem_detalhes: true }, 'aws'), 'Servidor ocupado com outro envio. Seu condomínio permanece na fila.');
  assert.equal(rotuloServidorUcondo({ estado: 'disponivel' }, []), 'Servidor online e disponível');
  assert.equal(rotuloServidorUcondo({ estado: 'sem_atualizacao' }, []), 'Servidor sem atualização recente');
  assert.equal(rotuloServidorUcondo(null, []), 'Estado do servidor indisponível');
});

test('tentativa corrigida preserva a falha no histórico e a retira da área de alertas', () => {
  const antiga = { id: 'falha', remoto: true, falhou: true, resolvidaPor: 'correcao' };
  const correcao = { id: 'correcao', remoto: true, completo: true };
  assert.deepEqual(classificarEnvios([antiga, correcao]), { agora: [], fila: [], historico: [antiga, correcao] });
});

test('marcação offline de um mês permanece pendente e não gera conclusão no cache', () => {
  const [card] = leiturasParaMes([{ id: 'amostraAgua', completo: false, mesReferencia: '2026-12' }], '2026-12',
    [{ id: 'amostraAgua', completo: true, intencao_ucondo: true, mes_referencia: '2026-12' }]);
  assert.equal(card.completo, false);
  assert.equal(card.conclusaoPendente, true);
  assert.equal(leiturasParaMes([card], '2027-01')[0].conclusaoPendente, false);
});
