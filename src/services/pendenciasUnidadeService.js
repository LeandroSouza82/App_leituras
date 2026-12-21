// Leitura das pendências abertas e decisão de 1 clique (RPC registrar_decisao_unidade).
import { supabase } from './supabase';

const COLUNAS = 'id,trabalho_id,servico,periodo,unidade_nome,codigo,mensagem,leitura_app,leitura_ucondo,status,decisao,created_at';

// Antes da migration existir no banco, a tela simplesmente não mostra nada.
const tabelaAusente = erro => ['42P01', 'PGRST205', 'PGRST202'].includes(erro?.code);

export const recursoPendenciasAtivo = () => {
  try {
    return import.meta.env?.VITE_PENDENCIAS_UNIDADE !== '0';
  } catch {
    return true;
  }
};

export async function listarPendencias(trabalhosIds) {
  const ids = [...new Set((trabalhosIds || []).filter(Boolean))];
  if (!ids.length || !recursoPendenciasAtivo()) return [];
  const { data, error } = await supabase.from('unidade_pendencias').select(COLUNAS)
    .in('trabalho_id', ids).in('status', ['aberta', 'decidida'])
    .order('created_at', { ascending: true }).limit(200);
  if (error) {
    if (tabelaAusente(error)) return [];
    throw new Error('Não foi possível carregar as pendências.');
  }
  return data || [];
}

export async function decidirPendencia(pendenciaId, acao, chave) {
  const { data, error } = await supabase.rpc('registrar_decisao_unidade', {
    p_pendencia_id: pendenciaId, p_decisao: acao, p_chave: chave,
  });
  if (error) throw new Error(error.message || 'Não foi possível registrar a decisão.');
  return data;
}
