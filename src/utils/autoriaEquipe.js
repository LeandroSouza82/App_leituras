// Autoria nas ações da equipe: quem concluiu o condomínio no mês e quem pediu o envio ao uCondo.
// Os nomes vêm da RPC equipe_pessoas (a própria conta, os convidados e os gestores ligados a ela).
import { leiturasParaMes } from './mesLeituras.js';

export const mapaDePessoas = (linhas) => new Map(
  (Array.isArray(linhas) ? linhas : [])
    .filter(p => p?.id && typeof p.nome === 'string' && p.nome.trim())
    .map(p => [String(p.id), p.nome.trim()]),
);

const NOME_PADRAO = 'outra pessoa da equipe';

// Nome de quem concluiu, só quando não foi a própria conta.
export const nomeDeQuemConcluiu = (leituraDoMes, userId, nomes) => {
  const autor = leituraDoMes?.concluido ? leituraDoMes.concluido_por : null;
  if (!autor || String(autor) === String(userId)) return null;
  return nomes?.get(String(autor)) || NOME_PADRAO;
};

// Nome de quem pediu o envio, só quando não foi a própria conta.
// Pedido do convidado: solicitado_por. Pedido feito pelo próprio gestor: user_id (visto pelo convidado).
export const nomeDeQuemEnviou = (pedido, userId, nomes) => {
  const autor = pedido?.solicitado_por || pedido?.user_id;
  if (!autor || String(autor) === String(userId)) return null;
  return nomes?.get(String(autor)) || NOME_PADRAO;
};

// Atualiza só o status do mês e a autoria dos cards que já estão na tela,
// respeitando marcações offline ainda não enviadas. Devolve o mesmo array se nada mudou.
export const mesclarStatusRemoto = (atuais, remotos, mesReferencia, pendencias = []) => {
  const porId = new Map(leiturasParaMes(remotos || [], mesReferencia, pendencias).map(r => [String(r.id), r]));
  let mudou = false;
  const resultado = atuais.map(item => {
    const remoto = porId.get(String(item.id));
    if (!remoto) return item;
    const concluidoPorNome = remoto.completo ? (remoto.concluidoPorNome || null) : null;
    const conclusaoPendente = remoto.conclusaoPendente;
    if (item.completo === remoto.completo && (item.concluidoPorNome || null) === concluidoPorNome
      && item.conclusaoPendente === conclusaoPendente) return item;
    mudou = true;
    return { ...item, completo: remoto.completo, mesReferencia, concluidoPorNome,
      ...('conclusaoPendente' in remoto ? { conclusaoPendente } : {}) };
  });
  return mudou ? resultado : atuais;
};
