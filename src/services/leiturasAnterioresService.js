import { armazenamentoOffline } from './armazenamentoOffline.js';
import { supabase } from './supabase.js';
import { temConexaoInternetUtil } from './networkQualityService.js';
import { parseLeituraNumerica } from '../utils/leituraNumerica.js';
import { getCurrentMonthKey } from '../utils/mesLeituras.js';

const PROPRIEDADE_POR_SERVICO = {
  AGUA: 'leitura_anterior',
  GAS: 'leitura_anterior_gas',
  ENERGIA: 'leitura_anterior_energia',
};

/**
 * Deduplica um array de leituras anteriores por unidade, preservando os dados mais recentes de cada unidade.
 * @param {Array} lista
 * @returns {Array}
 */
export const deduplicarGavetaAnteriores = (lista) => {
  if (!Array.isArray(lista) || lista.length === 0) return [];
  const map = new Map();
  for (const item of lista) {
    if (!item || !item.unidade) continue;
    const u = String(item.unidade).trim();
    if (!u) continue;
    const existing = map.get(u) || {};
    map.set(u, { ...existing, ...item, unidade: u });
  }
  return Array.from(map.values());
};

const matchUnidade = (a, b) => {
  const sa = String(a || '').trim().toLowerCase();
  const sb = String(b || '').trim().toLowerCase();
  if (sa === sb) return true;
  const na = sa.replace(/^(apartamento|apto|ap|a)[-\s]*/i, '');
  const nb = sb.replace(/^(apartamento|apto|ap|a)[-\s]*/i, '');
  return Boolean(na && nb && na === nb);
};

/**
 * Resolve a leitura anterior canônica de uma unidade para um serviço específico.
 * Utilizada de forma unificada na tela, validação ao salvar e exportação.
 *
 * @param {string|number} condominioId
 * @param {string} unidadeId
 * @param {'agua'|'gas'|'energia'|string} servico
 * @returns {number|null}
 */
export const obterLeituraAnterior = (condominioId, unidadeId, servico = 'AGUA') => {
  if (!condominioId || !unidadeId) return null;
  const condId = String(condominioId).trim();
  const uId = String(unidadeId).trim();
  const srv = String(servico || 'agua').toUpperCase();
  const propAlvo = PROPRIEDADE_POR_SERVICO[srv] || 'leitura_anterior';

  // 1. Gaveta unificada (leituras_anteriores_${condId}) - varre do final para o início (mais recente)
  const chaveUnificada = `leituras_anteriores_${condId}`;
  try {
    const raw = armazenamentoOffline.getItem(chaveUnificada);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        for (let i = parsed.length - 1; i >= 0; i--) {
          const item = parsed[i];
          if (item && matchUnidade(item.unidade, uId)) {
            if (item[propAlvo] !== undefined && item[propAlvo] !== null) {
              const num = parseLeituraNumerica(item[propAlvo]);
              if (num !== null) return num;
            }
          }
        }
      }
    }
  } catch (_) {}

  // 2. Gaveta por serviço (leituras_anteriores_${condId}_${srv}) - varre do final para o início
  const chaveServico = `leituras_anteriores_${condId}_${srv}`;
  try {
    const rawServico = armazenamentoOffline.getItem(chaveServico);
    if (rawServico) {
      const parsedServico = JSON.parse(rawServico);
      if (Array.isArray(parsedServico) && parsedServico.length > 0) {
        for (let i = parsedServico.length - 1; i >= 0; i--) {
          const item = parsedServico[i];
          if (item && matchUnidade(item.unidade, uId)) {
            if (item.leitura_anterior !== undefined && item.leitura_anterior !== null) {
              const num = parseLeituraNumerica(item.leitura_anterior);
              if (num !== null) return num;
            }
          }
        }
      }
    }
  } catch (_) {}

  return null;
};

/**
 * Retorna o mapa { [unidade]: number } com as leituras anteriores de todas as unidades
 * para o condomínio e serviço especificados.
 *
 * @param {string|number} condominioId
 * @param {'agua'|'gas'|'energia'|string} servico
 * @returns {Record<string, number>}
 */
export const obterMapaLeiturasAnteriores = (condominioId, servico = 'AGUA') => {
  if (!condominioId) return {};
  const condId = String(condominioId).trim();
  const srv = String(servico || 'agua').toUpperCase();
  const propAlvo = PROPRIEDADE_POR_SERVICO[srv] || 'leitura_anterior';
  const mapa = {};

  // 1. Lê gaveta unificada (itera em ordem; entradas posteriores sobrescrevem anteriores)
  const chaveUnificada = `leituras_anteriores_${condId}`;
  try {
    const raw = armazenamentoOffline.getItem(chaveUnificada);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || !item.unidade) continue;
          const u = String(item.unidade).trim();
          if (item[propAlvo] !== undefined && item[propAlvo] !== null) {
            const num = parseLeituraNumerica(item[propAlvo]);
            if (num !== null) mapa[u] = num;
          }
        }
      }
    }
  } catch (_) {}

  // 2. Complementa com gaveta por serviço para unidades sem valor na unificada
  const chaveServico = `leituras_anteriores_${condId}_${srv}`;
  try {
    const rawServico = armazenamentoOffline.getItem(chaveServico);
    if (rawServico) {
      const parsedServico = JSON.parse(rawServico);
      if (Array.isArray(parsedServico)) {
        for (const item of parsedServico) {
          if (!item || !item.unidade) continue;
          const u = String(item.unidade).trim();
          if (mapa[u] === undefined && item.leitura_anterior !== undefined && item.leitura_anterior !== null) {
            const num = parseLeituraNumerica(item.leitura_anterior);
            if (num !== null) mapa[u] = num;
          }
        }
      }
    }
  } catch (_) {}

  return mapa;
};

/**
 * Restaura silenciosamente a gaveta local `leituras_anteriores_${condominioId}`
 * buscando dados do Supabase (tabela `unidades_leituras`).
 *
 * Só executa quando:
 *   - Há conexão de rede
 *   - A chave local ainda não existe (app recém-instalado ou localStorage limpo)
 *   - O usuário está autenticado (garante isolamento por RLS)
 *
 * @param {string|number} condominioId - ID do condomínio a restaurar
 * @returns {Promise<void>}
 */
export const sincronizarLeiturasNuvemParaLocal = async (condominioId) => {
  if (!condominioId || !supabase) return;

  const chaveLocal = `leituras_anteriores_${condominioId}`;

  // Sai imediatamente se a gaveta local já existe — sem custo de rede
  const gaveta = armazenamentoOffline.getItem(chaveLocal);
  if (gaveta !== null) return;

  try {
    // Rede fraca é tratada como offline; o cache local continua sendo a fonte de trabalho.
    const redeUtil = await temConexaoInternetUtil();
    if (!redeUtil) return;

    // Confirma sessão ativa — respeita RLS do Supabase
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError) return;
    const userId = user?.id;
    if (!userId) return;

    // Busca as leituras anteriores do condomínio na nuvem.
    // A RLS da tabela `unidades_leituras` aplica as permissões de conta e de equipe.
    // O campo `condominio_nome` armazena o condominio_id conforme ucondoImportService.
    const { data, error } = await supabase
      .from('unidades_leituras')
      .select('unidade, leitura_anterior, servico, atualizado_em')
      .eq('condominio_nome', condominioId)
      .or('mes_referencia.is.null,mes_referencia.lte.' + getCurrentMonthKey())
      .order('mes_referencia', { ascending: true, nullsFirst: true })
      .order('atualizado_em', { ascending: true })
      .order('id');

    if (error || !data || data.length === 0) return;

    const unificadaPorUnidade = new Map();
    const leiturasPorServico = { AGUA: new Map(), GAS: new Map(), ENERGIA: new Map() };

    for (const row of data) {
      const unidade = String(row?.unidade || '').trim();
      const valor = parseLeituraNumerica(row?.leitura_anterior);
      const servico = String(row?.servico || 'AGUA').toUpperCase();
      const propriedade = PROPRIEDADE_POR_SERVICO[servico];
      if (!unidade || valor === null || !propriedade) continue;

      const entrada = unificadaPorUnidade.get(unidade) || { unidade };
      entrada[propriedade] = valor;
      unificadaPorUnidade.set(unidade, entrada);
      leiturasPorServico[servico].set(unidade, { unidade, leitura_anterior: valor });
    }

    const leiturasUnificadas = Array.from(unificadaPorUnidade.values());
    if (leiturasUnificadas.length === 0) return;

    armazenamentoOffline.setItem(chaveLocal, JSON.stringify(leiturasUnificadas));
    for (const [servico, mapa] of Object.entries(leiturasPorServico)) {
      if (mapa.size > 0) {
        armazenamentoOffline.setItem(
          `leituras_anteriores_${condominioId}_${servico}`,
          JSON.stringify(Array.from(mapa.values()))
        );
      }
    }

    window.dispatchEvent(new CustomEvent('offline_cache_hydrated', {
      detail: { condId: String(condominioId) },
    }));
  } catch {
    // Falha silenciosa — o app continua funcionando normalmente
  }
};
