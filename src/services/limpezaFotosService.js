import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from './arquivosOffline.js';
import { armazenamentoOffline, perfilOfflineAtivo } from './armazenamentoOffline.js';
import { supabase } from './supabase';
import { OFFLINE_QUEUE_KEYS } from './offlineQueueStorage.js';
import { criarLimpezaFotos, bytesDeBase64 } from './limpezaFotosCore.js';
import { md5DeBytes } from './md5.js';

const TAMANHO_PAGINA = 1000;
const LOTE_ASSINATURA = 100;

// Sem conta offline ativa as filas pareceriam vazias: nesse caso não limpa nada.
const exigirConta = () => {
  if (!perfilOfflineAtivo()) throw new Error('Conta offline não ativa. Limpeza cancelada.');
};

// Sem filtro por leiturista: o RLS decide o que a conta enxerga (inclui fotos da Equipe).
// A comparação é pelo hash do conteúdo, então só casa com a mesma foto.
const consultarNuvem = async () => {
  const urls = [];
  for (let inicio = 0; ; inicio += TAMANHO_PAGINA) {
    const { data, error } = await supabase
      .from('leituras_detalhes')
      .select('foto_url')
      .neq('foto_url', '')
      .order('id', { ascending: true })
      .range(inicio, inicio + TAMANHO_PAGINA - 1);
    if (error) throw error;
    for (const linha of data || []) if (linha.foto_url) urls.push(linha.foto_url);
    if (!data || data.length < TAMANHO_PAGINA) break;
  }
  return urls;
};

// Uma signed URL só é emitida para objeto que existe no bucket.
const confirmarStorage = async (paths) => {
  const existentes = new Set();
  for (let i = 0; i < paths.length; i += LOTE_ASSINATURA) {
    const lote = paths.slice(i, i + LOTE_ASSINATURA);
    const { data, error } = await supabase.storage.from('fotos_leituras').createSignedUrls(lote, 60);
    if (error) throw error;
    for (const item of data || []) {
      if (item?.signedUrl && !item.error && item.path) existentes.add(item.path);
    }
  }
  return existentes;
};

// Fotos antigas (set/out 2026) foram enviadas para leituras/<id>_<arquivo>.jpg, sem SHA-256
// no nome. O Storage guarda size e eTag (MD5 do conteúdo) de cada objeto: listamos a pasta
// (o RLS só mostra os objetos da própria conta) para comparar com a foto do aparelho.
const listarObjetosLegados = async () => {
  const objetos = [];
  for (let offset = 0; ; offset += TAMANHO_PAGINA) {
    const { data, error } = await supabase.storage.from('fotos_leituras').list('leituras', {
      limit: TAMANHO_PAGINA,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw error;
    for (const item of data || []) {
      if (!item?.name || !item.metadata) continue;
      objetos.push({ path: `leituras/${item.name}`, size: item.metadata.size, md5: item.metadata.eTag });
    }
    if (!data || data.length < TAMANHO_PAGINA) break;
  }
  return objetos;
};

// Quando cada condomínio/serviço/mês foi confirmado no uCondo (robô ou conferência manual).
const consultarEnviosUcondo = async () => {
  const { data, error } = await supabase.rpc('envios_ucondo_confirmados');
  if (error) throw error;
  return data || [];
};

const nucleo = criarLimpezaFotos({
  arquivos: Filesystem,
  directory: Directory.Data,
  storage: armazenamentoOffline,
  chavesFilas: OFFLINE_QUEUE_KEYS,
  consultarNuvem,
  confirmarStorage,
  listarObjetosLegados,
  consultarEnviosUcondo,
  md5: (base64) => md5DeBytes(bytesDeBase64(base64)),
});

let automaticaEmAndamento = null;
// O botão espera a limpeza automática terminar, para não ler as mesmas fotos duas vezes ao mesmo tempo.
const aguardarAutomatica = async () => { if (automaticaEmAndamento) await automaticaEmAndamento.catch(() => null); };

export const limpezaFotosService = {
  analisar: async (opcoes) => { exigirConta(); await aguardarAutomatica(); return nucleo.analisar(opcoes); },
  liberar: async (candidatos, opcoes) => { exigirConta(); return nucleo.liberar(candidatos, opcoes); },
  limpezaAutomatica: async () => { exigirConta(); return nucleo.limpezaAutomatica(); },
};

export const executarLimpezaAutomatica = () => {
  if (!Capacitor.isNativePlatform()) return Promise.resolve(null);
  if (!automaticaEmAndamento) {
    automaticaEmAndamento = limpezaFotosService.limpezaAutomatica()
      .catch(err => { console.warn('[LimpezaFotos] Limpeza automática não executada:', err); return null; })
      .finally(() => { automaticaEmAndamento = null; });
  }
  return automaticaEmAndamento;
};
