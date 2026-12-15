// Resumo do que ainda falta enviar, contado do mesmo jeito que os cards.
// Os cards contam FOTOS no aparelho; a fila conta LEITURAS. Itens da fila que
// não têm foto nos lotes (leitura sem foto, foto apagada do aparelho, item de
// outra conta) eram somados no aviso e não apareciam em card nenhum.
// Pura: sem disco, sem rede.

/**
 * @param {Array} fila      itens restantes da fila de envio
 * @param {Array} lotes     lotes como os cards mostram (com `arquivos`)
 * @param {(item: object, arquivo: object) => boolean} pertence
 * @param {(item: object) => string|null} donoDoItem
 * @param {string|null} userId conta logada
 */
export const resumirFilaRestante = (fila, lotes, pertence, donoDoItem, userId) => {
  const itens = Array.isArray(fila) ? fila : [];
  const arquivos = (Array.isArray(lotes) ? lotes : []).flatMap((l) => (Array.isArray(l?.arquivos) ? l.arquivos : []));

  const resumo = { fotos: 0, semFoto: 0, fotoNaoEncontrada: 0, outraConta: 0, total: itens.length };
  resumo.fotos = arquivos.filter((arquivo) => itens.some((item) => pertence(item, arquivo))).length;

  for (const item of itens) {
    if (arquivos.some((arquivo) => pertence(item, arquivo))) continue;
    if (userId && donoDoItem(item) !== userId) resumo.outraConta += 1;
    else if (item?.sem_medidor || !item?.fileName) resumo.semFoto += 1;
    else resumo.fotoNaoEncontrada += 1;
  }
  return resumo;
};

const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/** Texto do aviso depois da sincronização manual. */
export const mensagemResultadoSync = (r) => {
  if (!r || r.total === 0) return 'Sincronização concluída! Todas as fotos foram enviadas.';

  const linhas = [];
  if (r.fotos > 0) linhas.push(`Faltam ${pl(r.fotos, 'foto', 'fotos')} para enviar. Elas continuam guardadas e serão enviadas automaticamente.`);
  else linhas.push('Todas as fotos dos lotes foram enviadas.');

  const extras = [];
  if (r.semFoto > 0) extras.push(`${pl(r.semFoto, 'leitura sem foto', 'leituras sem foto')} aguardando envio`);
  if (r.fotoNaoEncontrada > 0) extras.push(`${pl(r.fotoNaoEncontrada, 'leitura cuja foto não está mais no aparelho', 'leituras cujas fotos não estão mais no aparelho')} (precisa tirar a foto de novo)`);
  if (r.outraConta > 0) extras.push(`${pl(r.outraConta, 'leitura de outra conta', 'leituras de outra conta')} (só envia entrando nela)`);
  if (extras.length) linhas.push('', 'Fora dos cards:', ...extras.map((e) => `• ${e}`));

  return linhas.join('\n');
};
