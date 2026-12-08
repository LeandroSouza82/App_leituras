// Convite recebido pelo link, guardado no aparelho até ser aceito ou fechado.
//
// A captura roda na inicialização, ANTES da tela de atualização obrigatória: assim o
// convite sobrevive quando a pessoa abre o link num app antigo, atualiza por cima
// (os dados do app são preservados) e depois abre o app pelo ícone.
import { conviteJaEncerrado, ouvirConvitesAndroid, TOKEN_CONVITE } from './conviteEquipe.js';

export const CHAVE_CONVITE_PENDENTE = 'fast_leituras_convite_pendente';

export function lerConvitePendente(storage = globalThis.localStorage) {
  try {
    const salvo = storage.getItem(CHAVE_CONVITE_PENDENTE);
    return TOKEN_CONVITE.test(salvo || '') ? salvo : null;
  } catch {
    return null;
  }
}

/**
 * Guarda o convite. O Android repete o link de abertura ao restaurar o app:
 * nesse caso um convite já fechado neste aparelho não volta.
 * Retorna true quando o convite ficou pendente.
 */
export function guardarConvitePendente(token, origem, storage = globalThis.localStorage) {
  if (!TOKEN_CONVITE.test(token || '')) return false;
  if (origem === 'abertura' && conviteJaEncerrado(token, storage)) return false;
  try {
    storage.setItem(CHAVE_CONVITE_PENDENTE, token);
  } catch {
    return false;
  }
  return true;
}

export function limparConvitePendente(token, storage = globalThis.localStorage) {
  try {
    if (!token || storage.getItem(CHAVE_CONVITE_PENDENTE) === token) storage.removeItem(CHAVE_CONVITE_PENDENTE);
  } catch { /* armazenamento indisponível */ }
}

/** Inicialização do app nativo: guarda o convite do link de abertura antes de qualquer tela. */
export function capturarConviteNaInicializacao(app, storage = globalThis.localStorage) {
  return ouvirConvitesAndroid(app, (token, origem) => guardarConvitePendente(token, origem, storage), () => {});
}
