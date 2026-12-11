// Recontagem dos pendentes dos lotes offline a partir da fila de envio.
// Pura: não lê o disco nem a rede, para rodar a cada foto que sai da fila.

import { temporizadoresNativos } from './temporizadores.js';

/**
 * Atualiza isPending de cada foto e o total de pendentes de cada lote.
 * Lote sem mudança mantém a mesma referência, para a tela não redesenhar à toa.
 * Quando um lote passa de pendentes > 0 para 0, ganha `recemEnviado: true`.
 *
 * @param {Array} lotes  lotes como a tela já carregou (com `arquivos`)
 * @param {Array} fila   itens ainda na fila de envio
 * @param {(itemFila: object, arquivo: object) => boolean} pertence
 */
export const recontarPendentes = (lotes, fila, pertence) => {
  if (!Array.isArray(lotes)) return lotes;
  const itens = Array.isArray(fila) ? fila : [];
  let mudouAlgum = false;

  const proximos = lotes.map((lote) => {
    const arquivos = Array.isArray(lote?.arquivos) ? lote.arquivos : [];
    let mudouArquivo = false;
    const novosArquivos = arquivos.map((arquivo) => {
      const isPending = itens.some((item) => pertence(item, arquivo));
      if (isPending === !!arquivo.isPending) return arquivo;
      mudouArquivo = true;
      return { ...arquivo, isPending };
    });
    const pendentes = novosArquivos.filter((a) => a.isPending).length;
    const anteriores = Number(lote?.pendentes) || 0;
    if (!mudouArquivo && pendentes === anteriores) return lote;

    mudouAlgum = true;
    return {
      ...lote,
      arquivos: mudouArquivo ? novosArquivos : arquivos,
      pendentes,
      recemEnviado: anteriores > 0 && pendentes === 0 ? true : (pendentes === 0 ? !!lote.recemEnviado : false),
    };
  });

  return mudouAlgum ? proximos : lotes;
};

/**
 * Junta vários avisos seguidos em uma chamada só (a fila avisa a cada foto enviada).
 * Retorna a função agendadora e `cancelar` para a limpeza do efeito.
 */
export const agruparChamadas = (fn, esperaMs = 300, timers = temporizadoresNativos) => {
  let id = null;
  const agendar = () => {
    if (id !== null) return;
    id = timers.set(() => { id = null; fn(); }, esperaMs);
  };
  agendar.cancelar = () => { if (id !== null) timers.clear(id); id = null; };
  return agendar;
};

/**
 * Na recarga completa do disco, mantém o selo "Tudo enviado" dos lotes que
 * continuam sem pendentes (a recarga monta os lotes do zero).
 */
export const manterSeloEnviado = (anteriores, novos) => {
  if (!Array.isArray(novos) || !Array.isArray(anteriores)) return novos;
  const enviados = new Set(anteriores.filter((l) => l?.recemEnviado).map((l) => l.pathFisico));
  if (!enviados.size) return novos;
  return novos.map((l) => (enviados.has(l.pathFisico) && !(Number(l.pendentes) > 0) ? { ...l, recemEnviado: true } : l));
};
