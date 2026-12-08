import { supabase, criarClienteParaToken } from './supabase';
import { exigirContaOffline } from './offlineQueueStorage';

/**
 * Responde à pergunta do robô "o mês já está lançado no uCondo; lançar no seguinte?".
 * - aceitar: o servidor passa os trabalhos deste envio para o mês sugerido;
 * - sempre: o condomínio fica marcado para lançar um mês à frente daqui em diante.
 * A retomada do envio continua sendo feita pelo fluxo normal do cartão.
 */
export const responderSugestaoMes = async ({ userId, sugestaoId, aceitar, sempre }) => {
  exigirContaOffline(userId);
  if (!sugestaoId) throw new Error('Pergunta não encontrada.');
  const { data, error } = await supabase.auth.getSession();
  if (error || data?.session?.user?.id !== userId) throw new Error('Entre novamente na sua conta.');
  const assertActive = () => exigirContaOffline(userId);
  const client = criarClienteParaToken(data.session.access_token, assertActive);
  const resposta = await client.rpc('responder_sugestao_mes_ucondo', {
    p_sugestao_id: sugestaoId, p_aceitar: aceitar === true, p_sempre: aceitar === true && sempre === true,
  });
  assertActive();
  if (resposta.error) throw new Error(resposta.error.message || 'Não foi possível registrar a resposta.');
  return resposta.data;
};
