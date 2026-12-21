// Regras de versão do app Android. A fonte é a linha 'android' da tabela public.app_versao
// (leitura pública). Para publicar uma versão nova, atualize essa linha no Supabase.
import { urlApkOficial } from './conviteEquipe.js';

export const CHAVE_AVISO_VERSAO_FECHADO = 'fast_leituras_aviso_versao_fechado';
const CAMPOS = 'versao_minima_codigo,versao_atual_codigo,versao_atual_nome,url_apk';

// Converte a linha do banco em uma configuração confiável, ou null se algo estiver fora do esperado.
export function normalizarConfigVersao(linha) {
  if (!linha) return null;
  const minima = Number(linha.versao_minima_codigo);
  const atual = Number(linha.versao_atual_codigo);
  const nome = String(linha.versao_atual_nome || '').trim();
  const url = urlApkOficial(linha.url_apk);
  if (!Number.isInteger(minima) || !Number.isInteger(atual) || minima < 1 || atual < minima) return null;
  if (!/^\d+\.\d+\.\d+$/.test(nome) || !url) return null;
  return { minima, atual, nome, url };
}

// 'bloqueio': abaixo da mínima (atualização obrigatória).
// 'aviso': abaixo da mais nova, mas ainda aceita.
// 'ok': atualizada, ou sem dados suficientes para decidir (nunca bloqueia por falta de rede).
export function situacaoVersao(codigoInstalado, config) {
  if (!Number.isInteger(codigoInstalado) || !config) return 'ok';
  if (codigoInstalado < config.minima) return 'bloqueio';
  if (codigoInstalado < config.atual) return 'aviso';
  return 'ok';
}

export function codigoDaInfo(info) {
  const codigo = Number.parseInt(String(info?.build ?? ''), 10);
  return Number.isInteger(codigo) && codigo > 0 ? codigo : null;
}

// O aviso fechado vale só até o app ser fechado (sessionStorage): ao abrir de novo,
// enquanto não atualizar, o aviso volta a aparecer.
export function avisoVersaoFechado(config, storage = globalThis.sessionStorage) {
  try {
    return Boolean(config) && storage.getItem(CHAVE_AVISO_VERSAO_FECHADO) === String(config.atual);
  } catch {
    return false;
  }
}

export function fecharAvisoVersao(config, storage = globalThis.sessionStorage) {
  if (!config) return;
  try { storage.setItem(CHAVE_AVISO_VERSAO_FECHADO, String(config.atual)); } catch { /* Armazenamento indisponível. */ }
}

export async function buscarConfigVersao(client) {
  try {
    const { data, error } = await client.from('app_versao').select(CAMPOS).eq('plataforma', 'android').maybeSingle();
    return error ? null : normalizarConfigVersao(data);
  } catch {
    return null;
  }
}

// Versão para páginas sem o cliente do Supabase (página do convite): REST com a chave pública.
export async function buscarConfigVersaoPublica(env, fetcher = globalThis.fetch) {
  const base = String(env?.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const chave = String(env?.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!base || !chave || typeof fetcher !== 'function') return null;
  try {
    const resposta = await fetcher(`${base}/rest/v1/app_versao?plataforma=eq.android&select=${CAMPOS}`, {
      headers: { apikey: chave, Authorization: `Bearer ${chave}`, Accept: 'application/json' },
    });
    if (!resposta.ok) return null;
    const linhas = await resposta.json();
    return normalizarConfigVersao(Array.isArray(linhas) ? linhas[0] : null);
  } catch {
    return null;
  }
}

// Última release publicada no GitHub (API pública, sem chave). Usada pela página do convite
// para oferecer sempre o APK mais novo, mesmo se a linha do Supabase ficar desatualizada.
export const URL_ULTIMA_RELEASE = 'https://api.github.com/repos/LeandroSouza82/App_leituras/releases/latest';
const PREFIXO_DOWNLOAD = 'https://github.com/LeandroSouza82/App_leituras/releases/download/';

export function normalizarReleaseGithub(release) {
  if (!release || release.draft || release.prerelease) return null;
  const nome = String(release.tag_name || '').trim().replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(nome)) return null;
  const apk = (Array.isArray(release.assets) ? release.assets : [])
    .find(asset => /\.apk$/i.test(String(asset?.name || ''))
      && String(asset?.browser_download_url || '').startsWith(PREFIXO_DOWNLOAD));
  const url = urlApkOficial(apk?.browser_download_url);
  return url ? { nome, url } : null;
}

export async function buscarUltimaReleaseGithub(fetcher = globalThis.fetch) {
  if (typeof fetcher !== 'function') return null;
  try {
    const resposta = await fetcher(URL_ULTIMA_RELEASE, { headers: { Accept: 'application/vnd.github+json' } });
    if (!resposta.ok) return null;
    return normalizarReleaseGithub(await resposta.json());
  } catch {
    return null;
  }
}

// Compara "1.2.39" com "1.2.34" número a número. Positivo quando a primeira é mais nova.
export function compararVersoes(a, b) {
  const pa = String(a || '').split('.').map(Number);
  const pb = String(b || '').split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diferenca = (pa[i] || 0) - (pb[i] || 0);
    if (diferenca) return diferenca;
  }
  return 0;
}

// Entre as fontes que responderam ({ nome, url }), fica a de versão mais alta.
export function versaoMaisNova(...opcoes) {
  return opcoes.filter(opcao => opcao?.url && /^\d+\.\d+\.\d+$/.test(String(opcao.nome || '')))
    .reduce((melhor, opcao) => (!melhor || compararVersoes(opcao.nome, melhor.nome) > 0 ? opcao : melhor), null);
}
