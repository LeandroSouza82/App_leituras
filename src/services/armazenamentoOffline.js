export const OFFLINE_OWNER_KEY = 'fastleituras_offline_owner_v1';

const PREFIXO_CONTA = 'fastleituras_offline_v2:';
let perfilAtivo = null;

export function ativarArmazenamentoOffline(userId, storage = globalThis.localStorage) {
  if (typeof userId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId)) {
    throw new Error('Entre na sua conta para acessar os dados offline.');
  }
  if (perfilAtivo?.userId === userId && perfilAtivo.storage === storage) return userId;

  // A versão antiga mantinha todos os dados sob um único dono. Conservar
  // esse vínculo evita copiar fotos e evita atribuir dados órfãos ao novo login.
  const legado = storage.getItem(OFFLINE_OWNER_KEY) === userId;
  perfilAtivo = Object.freeze({ userId, storage, legado });
  return userId;
}

export function desativarArmazenamentoOffline() {
  perfilAtivo = null;
}

export function perfilOfflineAtivo() {
  return perfilAtivo;
}

const prefixo = perfil => PREFIXO_CONTA + perfil.userId + ':';

function chaveFisica(perfil, chave) {
  if (typeof chave !== 'string' || chave === OFFLINE_OWNER_KEY || chave.startsWith(PREFIXO_CONTA)) {
    throw new Error('Chave de armazenamento offline inválida.');
  }
  return perfil.legado ? chave : prefixo(perfil) + chave;
}

function exigirPerfil() {
  if (!perfilAtivo) throw new Error('A conta mudou ou foi desconectada. Os dados foram preservados.');
  return perfilAtivo;
}

export const armazenamentoOffline = {
  getItem(chave) {
    const perfil = perfilAtivo;
    return perfil ? perfil.storage.getItem(chaveFisica(perfil, chave)) : null;
  },
  setItem(chave, valor) {
    const perfil = exigirPerfil();
    perfil.storage.setItem(chaveFisica(perfil, chave), valor);
  },
  removeItem(chave) {
    const perfil = exigirPerfil();
    perfil.storage.removeItem(chaveFisica(perfil, chave));
  },
  chaves() {
    const perfil = perfilAtivo;
    if (!perfil) return [];
    const chaves = [];
    const namespace = prefixo(perfil);
    for (let i = 0; i < perfil.storage.length; i++) {
      const chave = perfil.storage.key(i);
      if (!chave || chave === OFFLINE_OWNER_KEY) continue;
      if (perfil.legado) {
        if (!chave.startsWith(PREFIXO_CONTA)) chaves.push(chave);
      } else if (chave.startsWith(namespace)) {
        chaves.push(chave.slice(namespace.length));
      }
    }
    return chaves;
  },
};

export function chavesDoArmazenamento(storage) {
  return storage.chaves?.() ?? Array.from({ length: storage.length }, (_, index) => storage.key(index));
}
