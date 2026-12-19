// Only a row map emitted for the exact export and report numbering can identify a unit.
const categorias = [
  // Códigos estruturados do robô vêm antes do texto livre (ex.: "tempo esgotado" dentro da mensagem).
  ['SESSAO_EXPIRADA', /\bSESSAO_EXPIRADA\b/, 'O login no uCondo não passou e o envio parou.', 'Reautentique a sessão do uCondo e depois continue o envio.'],
  ['SUBSTITUICAO_AGUARDANDO', /substitui[cç][aã]o.{0,40}aguardando decis[aã]o/i, 'A troca de leituras está aguardando decisão.', 'Nada foi sobrescrito no uCondo. Decida no aplicativo se quer substituir ou manter.'],
  ['LEITURA_MENOR', /leitura (?:atual )?(?:é |e )?menor .*anterior/i, 'A leitura atual é menor que a anterior.', 'Confira a foto do medidor e a leitura anterior no uCondo.'],
  ['UNIDADE_NAO_LOCALIZADA', /unidade.*(?:não encontrad|não localizad|inexistente)/i, 'O uCondo não encontrou a unidade.', 'Confira bloco e apartamento no cadastro do uCondo.'],
  ['CONDOMINIO_NAO_LOCALIZADO', /condom[ií]nio.*(?:não encontrad|não localizad|inexistente)/i, 'O uCondo não encontrou o condomínio.', 'Confira o cadastro e o nome oficial.'],
  ['NOME_DIVERGENTE', /nome.*(?:diverg|não correspond)/i, 'O nome diverge do cadastro do uCondo.', 'Confira o nome oficial do condomínio.'],
  ['COMPETENCIA_JA_LANCADA', /(?:compet[eê]ncia|m[eê]s).*já (?:lançad|importad)/i, 'A competência já foi lançada no uCondo.', 'Confira o mês antes de confirmar outro lançamento.'],
  ['COMPETENCIA_INDISPONIVEL', /(?:compet[eê]ncia|m[eê]s).*(?:indispon[ií]vel|não encontrad|não localizad)/i, 'A competência está indisponível.', 'Confira o mês selecionado no uCondo.'],
  ['DOWNLOAD_FOTO', /(?:download|baixar).{0,45}foto|foto.{0,45}(?:download|baixar)/i, 'O robô não conseguiu baixar a foto.', 'Confira se a foto está sincronizada e disponível.'],
  ['FOTO_NAO_LOCALIZADA', /foto.*(?:não localizad|não encontrad|ausente)/i, 'A foto não foi localizada.', 'Confira a foto no aplicativo.'],
  ['FOTO_REJEITADA', /foto.*(?:rejeitad|recusad)/i, 'O uCondo rejeitou a foto.', 'Confira a foto e a unidade no AutoFast.'],
  ['CONEXAO', /falha.*conex[aã]o|connection (?:reset|refused)|net::ERR_/i, 'A conexão foi interrompida.', 'Confira a conexão e o estado registrado antes de continuar.'],
  ['TIMEOUT', /timeout|tempo (?:limite|esgotado)/i, 'O uCondo demorou a responder.', 'Confira o resultado da última operação no AutoFast.'],
  ['SESSAO_EXPIRADA', /sess[aã]o.*(?:expirad|expirou)/i, 'A sessão do uCondo expirou.', 'Entre novamente no AutoFast e confira a última operação.'],
  ['CAPTCHA', /captcha|verifica[cç][aã]o humana/i, 'O uCondo está aguardando verificação humana.', 'Conclua a verificação autorizada no AutoFast.'],
  ['AUTENTICACAO', /autentica[cç][aã]o necess[aá]ria|faça login|login necess[aá]rio/i, 'O AutoFast precisa de autenticação.', 'Entre no AutoFast e confira a sessão do uCondo.'],
  ['IMPORTACAO_INCERTA', /importa[cç][aã]o anterior sem confirma[cç][aã]o/i, 'Uma importação anterior continua sem confirmação.', 'Confira o resultado no uCondo antes de solicitar novo envio.'],
  ['CHECKPOINT_DIVERGENTE', /checkpoint.*(?:diverg|reconcilia)/i, 'O progresso registrado diverge do uCondo.', 'Confira as unidades pendentes no AutoFast.'],
  ['PARCIAL', /parcialmente confirmad|envio parcial/i, 'Parte do envio já foi confirmada.', 'Confira as unidades restantes no AutoFast.'],
  ['SERVIDOR', /servidor (?:indispon[ií]vel|offline)/i, 'O servidor está indisponível.', 'Aguarde a conexão voltar e atualize o checkpoint.'],
];
const exigeConferencia = new Set([
  'CONSUMO_NEGATIVO', 'LEITURA_MENOR', 'COMPETENCIA_JA_LANCADA', 'CAPTCHA',
  'IMPORTACAO_INCERTA', 'CHECKPOINT_DIVERGENTE', 'PARCIAL',
]);

const mensagemSegura = texto => String(texto || '')
  .replace(/\b(?:https?:\/\/|file:\/\/|s3:\/\/)\S+/gi, '[endereço omitido]')
  .replace(/\b(?:diagnóstico local|authorization|cookie|token|senha|password|secret|session[_ -]?id|api[_ -]?key|credencia(?:l|is)|bearer)\b[\s\S]*/i, '[detalhes protegidos]')
  .replace(/(?:[A-Za-z]:\\|\/(?:home|var|tmp|mnt|opt|srv|Users)\/)\S+/g, '[caminho omitido]')
  .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[token omitido]')
  .slice(0, 500)
  .trim();

const decimal4 = value => {
  if (value === null || value === undefined || !/^-?\d+(?:[.,]\d{1,4})?$/.test(String(value))) return null;
  const resultado = Math.round(Number(String(value).replace(',', '.')) * 10000);
  return Number.isSafeInteger(resultado) ? resultado : null;
};

export function interpretarErroUcondo(evento, exportacao) {
  const texto = String(evento?.mensagem || '').trim();
  if (!texto) return null;

  const consumo = texto.match(/consumo apurado (?:é|e) inv[aá]lido\s*\((-?\d+(?:[.,]\d{1,4})?)\)/i);
  const linha = Number(texto.match(/\bLinha\s+(\d+)\b/i)?.[1]) || null;
  const negativo = consumo?.[1]?.startsWith('-');
  const [codigo, , titulo, orientacao] = negativo
    ? ['CONSUMO_NEGATIVO', null, 'O uCondo rejeitou uma leitura porque identificou um consumo negativo.',
      'Confira a foto do medidor e a leitura anterior no uCondo. Corrija a divergência antes de solicitar novo envio.']
    : categorias.find(([, padrao]) => padrao.test(texto))
      || ['DESCONHECIDO', null, 'O envio precisa de atenção.', 'Confira o detalhe e o último estado confirmado no AutoFast.'];

  const exportacaoComprovada = linha && evento.trabalhoId && evento.versaoManifesto
    && evento.trabalhoId === exportacao?.trabalhoId && evento.versaoManifesto === exportacao?.versaoManifesto
    && exportacao.numeracao === 'relatorio-ucondo'
    && Array.isArray(exportacao.linhas);
  const correspondencias = exportacaoComprovada ? exportacao.linhas.filter(item => item.linha === linha) : [];
  const item = correspondencias.length === 1 ? correspondencias[0] : null;
  const enviada = decimal4(item?.leitura);
  const anterior = decimal4(item?.leituraAnteriorConfirmada);
  const consumoInteiro = decimal4(consumo?.[1]);
  const estimada = anterior === null && enviada !== null && consumoInteiro !== null ? enviada - consumoInteiro : null;

  return {
    codigo, titulo, orientacao, linha, unidade: item?.unidade || null, bloco: item?.bloco || null,
    apartamento: item?.apartamento || null, servico: evento.servico || null,
    leituraEnviada: enviada === null ? null : enviada / 10000,
    leituraAnterior: (anterior ?? estimada) === null ? null : (anterior ?? estimada) / 10000,
    leituraAnteriorEstimada: estimada !== null,
    consumo: consumoInteiro === null ? null : consumoInteiro / 10000,
    original: mensagemSegura(texto),
    exigeConferencia: exigeConferencia.has(codigo),
    instante: evento.instante || null,
  };
}

export function diagnosticarErrosUcondo({ eventos = [], ultimo, exportacao }) {
  const erros = eventos.map(evento => interpretarErroUcondo(evento, exportacao)).filter(Boolean);
  const atual = interpretarErroUcondo(ultimo, exportacao) || erros.at(-1);
  if (!atual) return null;
  const original = erros.find(erro => !['IMPORTACAO_INCERTA', 'DESCONHECIDO'].includes(erro.codigo)) || erros[0] || atual;
  return { original, atual, erros, exigeConferencia: atual.exigeConferencia || original.exigeConferencia };
}
