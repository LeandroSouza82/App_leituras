// Regras puras das pendências por unidade (sem rede, sem React).
// Os botões oferecidos aqui são os mesmos que o banco aceita em registrar_decisao_unidade.

export const ACOES = {
  substituir: { rotulo: 'Substituir no uCondo', tipo: 'principal' },
  manter: { rotulo: 'Manter conciliado', tipo: 'secundario' },
  reenviar_foto: { rotulo: 'Reenviar foto', tipo: 'principal' },
  reautenticar: { rotulo: 'Reautenticar sessão', tipo: 'principal' },
  pular: { rotulo: 'Pular unidade', tipo: 'secundario' },
};

const ACOES_POR_CODIGO = {
  LEITURA_EXISTENTE_DIVERGENTE: ['substituir', 'manter', 'pular'],
  FOTO_EXISTENTE: ['substituir', 'manter', 'pular'],
  ARQUIVO_AUSENTE: ['reenviar_foto', 'pular'],
  JANELA_NAO_ABRIU: ['reenviar_foto', 'pular'],
  MODAL_DESCONHECIDO: ['reenviar_foto', 'pular'],
  RESULTADO_INCERTO: ['manter', 'reenviar_foto', 'pular'],
  SESSAO_EXPIRADA: ['reautenticar'],
};

const MOTIVOS = {
  LEITURA_EXISTENTE_DIVERGENTE: 'O uCondo já tem uma leitura diferente desta.',
  FOTO_EXISTENTE: 'O uCondo já tem uma foto nesta unidade.',
  ARQUIVO_AUSENTE: 'A foto não foi encontrada para envio.',
  JANELA_NAO_ABRIU: 'A janela de foto do uCondo não abriu.',
  MODAL_DESCONHECIDO: 'O uCondo mostrou um aviso inesperado.',
  RESULTADO_INCERTO: 'Não deu para confirmar se a foto ficou salva.',
  SESSAO_EXPIRADA: 'O login no uCondo não passou.',
};

export const ROTULO_AGUARDANDO = 'Aguardando decisão';

export const acoesDaPendencia = codigo =>
  (ACOES_POR_CODIGO[codigo] || []).map(id => ({ id, ...ACOES[id] }));

export const motivoDaPendencia = pendencia =>
  MOTIVOS[pendencia?.codigo] || 'Esta unidade precisa de uma decisão.';

export const tituloDaPendencia = pendencia =>
  pendencia?.unidade_nome ? `Unidade ${pendencia.unidade_nome}` : 'Envio inteiro';

// Uma pendência só mostra botões enquanto está aberta. Decidida = esperando o robô.
export const estadoDaPendencia = pendencia => {
  if (pendencia?.status === 'aberta') return { rotulo: ROTULO_AGUARDANDO, botoes: true };
  if (pendencia?.status === 'decidida') {
    const escolhida = ACOES[pendencia.decisao]?.rotulo || 'Decisão registrada';
    return { rotulo: `${escolhida} · aguardando o robô`, botoes: false };
  }
  return { rotulo: '', botoes: false };
};

// Mesma chave para o mesmo clique repetido: o banco devolve a decisão já gravada.
export const chaveDecisao = (pendenciaId, acao) => `${pendenciaId}:${acao}`;

export const pendenciasVisiveis = lista =>
  (lista || []).filter(p => p && (p.status === 'aberta' || p.status === 'decidida'));
