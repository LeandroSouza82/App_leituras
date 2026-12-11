// Tempo limite para operações de rede do envio em segundo plano.
// Sem isso, uma conexão móvel que "trava" (nem responde nem cai) deixa a
// sincronização presa para sempre: o aviso "Sincronizando..." não some e
// nenhum novo envio automático começa.

export class TempoEsgotadoError extends Error {
  constructor(mensagem = 'A conexão demorou demais para responder.') {
    super(mensagem);
    this.name = 'TempoEsgotadoError';
  }
}

/** Rejeita se a promessa não terminar em `ms`. Não cancela a operação original. */
export const comTempoLimite = (promessa, ms, mensagem) => {
  let id;
  const limite = new Promise((_, rejeitar) => {
    id = setTimeout(() => rejeitar(new TempoEsgotadoError(mensagem)), ms);
  });
  return Promise.race([Promise.resolve(promessa), limite]).finally(() => clearTimeout(id));
};

/**
 * Envolve um fetch para abortar a requisição depois de `ms`.
 * Respeita um `signal` que já venha nas opções (aborta se qualquer um disparar).
 */
export const fetchComTempoLimite = (fetchFn, ms) => (recurso, opcoes = {}) => {
  const controle = new AbortController();
  const externo = opcoes?.signal;
  const abortarPorFora = () => controle.abort(externo.reason);
  if (externo) {
    if (externo.aborted) controle.abort(externo.reason);
    else externo.addEventListener('abort', abortarPorFora, { once: true });
  }
  const id = setTimeout(() => controle.abort(new TempoEsgotadoError()), ms);
  return fetchFn(recurso, { ...opcoes, signal: controle.signal }).finally(() => {
    clearTimeout(id);
    externo?.removeEventListener?.('abort', abortarPorFora);
  });
};
