// Apresentação dos envios ao uCondo nas abas Agora / Na fila / Histórico.
// Pura: recebe os cards já calculados (progressoTransferencia) e só decide
// onde cada um aparece e com quais palavras. Não muda nenhuma regra de envio.

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
  'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const SERVICOS = { AGUA: 'Água', GAS: 'Gás', ENERGIA: 'Energia' };
const ETAPAS_DE_FILA = new Set(['Na fila do servidor', 'Aguardando o robô']);
const DIA_MS = 24 * 60 * 60 * 1000;

/** Falha mais antiga que isso sai de "Agora" e fica só no histórico. */
export const FALHA_RECENTE_MS = 7 * DIA_MS;

/**
 * Pedidos guardados no celular que ainda não aparecem como pedido do servidor.
 * Com o servidor já consultado, um pedido local com serverId fora da lista é
 * antigo (a consulta traz só os mais recentes): o servidor já o recebeu, então
 * não é mostrado de novo como "em andamento".
 */
export const pedidosLocaisPendentes = (locais, remotosIds, servidorConsultado) => (locais || [])
  .filter(p => !remotosIds.has(p.serverId))
  .filter(p => !(servidorConsultado && p.serverId));

const momentoDoCard = card => {
  const t = Date.parse(card.atualizadoEm || card.criadoEm || '');
  return Number.isFinite(t) ? t : null;
};

/**
 * Separa os cards nas três abas. A ordem de entrada é preservada.
 * Toda falha fica no histórico (filtro "Com falha"); as recentes também em "Agora",
 * onde dá para continuar o envio na hora.
 */
export const classificarEnvios = (cards, agora = Date.now()) => {
  const abas = { agora: [], fila: [], historico: [] };
  for (const card of cards || []) {
    if (card.completo || card.resolvidaPor) { abas.historico.push(card); continue; }
    if (card.falhou) {
      const momento = momentoDoCard(card);
      if (momento === null || agora - momento <= FALHA_RECENTE_MS) abas.agora.push(card);
      if (card.remoto) abas.historico.push(card);
      continue;
    }
    if (!card.remoto || ETAPAS_DE_FILA.has(card.etapa)) { abas.fila.push(card); continue; }
    abas.agora.push(card);
  }
  return abas;
};

/** "2026-12" -> "Dezembro de 2026". */
export const rotuloMes = periodo => {
  const [ano, mes] = String(periodo || '').split('-').map(Number);
  return ano && mes >= 1 && mes <= 12 ? `${MESES[mes - 1]} de ${ano}` : 'Sem mês';
};

/** "2026-12" -> "Dezembro". */
export const nomeMes = periodo => {
  const mes = Number(String(periodo || '').split('-')[1]);
  return mes >= 1 && mes <= 12 ? MESES[mes - 1] : '';
};

export const dataEventoHistorico = card =>
  [card.finalizadoEm, card.atualizadoEm, card.criadoEm].find(data => Number.isFinite(Date.parse(data)));

/** Agrupa por mês e ordena os envios pelo término dentro de cada grupo. */
export const agruparPorMes = cards => {
  const grupos = new Map();
  for (const card of cards || []) {
    const chave = card.periodo || '';
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(card);
  }
  return [...grupos.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([periodo, itens]) => ({
      periodo,
      rotulo: rotuloMes(periodo),
      itens: itens.sort((a, b) =>
        (Date.parse(dataEventoHistorico(b)) || 0) - (Date.parse(dataEventoHistorico(a)) || 0)),
    }));
};

/** ["AGUA","GAS"] -> "Água e gás". */
export const rotuloServicos = servicos => {
  const nomes = (servicos || []).map(s => SERVICOS[s] || s);
  if (!nomes.length) return '';
  const texto = nomes.length === 1 ? nomes[0]
    : `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1).toLowerCase()}`;
  return texto.charAt(0).toUpperCase() + texto.slice(1);
};

const doisDigitos = n => String(n).padStart(2, '0');
const horaMinuto = d => `${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}`;

/** "agora mesmo", "há 3 min", "hoje, 15:40", "ontem, 15:40", "7 dez, 17:25". */
export const tempoRelativo = (iso, agora = Date.now()) => {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const diff = Math.max(0, agora - t);
  if (diff < 60 * 1000) return 'agora mesmo';
  if (diff < 60 * 60 * 1000) return `há ${Math.floor(diff / 60000)} min`;
  const d = new Date(t);
  const hoje = new Date(agora);
  const mesmoDia = (a, b) => a.toDateString() === b.toDateString();
  if (mesmoDia(d, hoje)) return `hoje, ${horaMinuto(d)}`;
  if (mesmoDia(d, new Date(agora - DIA_MS))) return `ontem, ${horaMinuto(d)}`;
  return `${d.getDate()} ${MESES_CURTOS[d.getMonth()]}, ${horaMinuto(d)}`;
};

/** Título curto e sem termos técnicos para o estado do envio. */
export const tituloEtapa = card => {
  if (card.completo) return 'Tudo lançado no uCondo';
  if (card.exigeConferencia) return 'Precisa conferir no AutoFast';
  if (card.falhou) return 'Envio pausado';
  if (!card.remoto) return card.erro ? 'Envio pausado' : 'Subindo do celular';
  const mapa = {
    'Enviando e conferindo fotos': 'Enviando as fotos',
    'Enviando e conferindo leituras': 'Lançando as leituras',
    'Sem atualização do robô': 'Robô sem sinal no momento',
    'Aguardando conferência no AutoFast': 'Aguardando conferência no AutoFast',
    'Conferir confirmação final': 'Conferindo o final do envio',
    'Na fila do servidor': 'Na fila',
    'Aguardando o robô': 'Aguardando o robô',
  };
  return mapa[card.etapa] || card.etapa || '';
};

/** Explicação de uma linha para a falha, sem detalhes técnicos. */
export const explicacaoFalha = card => {
  if (card.exigeConferencia) return 'Confira o diagnóstico no AutoFast antes de continuar.';
  if (card.bloqueiaRetomada) return 'Parte do envio já foi confirmada. Confira as unidades restantes no AutoFast.';
  return 'Confira o último estado registrado no AutoFast antes de continuar.';
};

/** Fotos que o robô precisa enviar (unidades sem medidor não têm foto). */
export const fotosEsperadas = card => Math.max(0, (card.total || 0) - (card.semFoto || 0));
/** Leituras que entram na grade (unidades sem medidor fora da grade não contam). */
export const leiturasEsperadas = card => Math.max(0, (card.total || 0) - (card.foraGrade || 0));

/** "Água e gás · 48 leituras · 96 fotos" (concluído) ou "Pausado na foto 35 de 102". */
export const resumoHistorico = card => {
  const servicos = rotuloServicos(card.servicos);
  if (card.resolvidaPor) return [servicos, 'Resolvido em outro envio'].filter(Boolean).join(' · ');
  if (!card.completo && card.remoto && card.falhou) {
    const fotos = fotosEsperadas(card);
    return card.leituras >= leiturasEsperadas(card) && fotos > 0
      ? `Pausado na foto ${Math.min(card.fotos + 1, fotos)} de ${fotos}`
      : 'Pausado antes de lançar as leituras';
  }
  const partes = [servicos];
  if (card.remoto) {
    partes.push(`${card.leituras} leituras`);
    if (card.fotos) partes.push(`${card.fotos} fotos`);
  }
  return partes.filter(Boolean).join(' · ');
};

/** Contagens para os atalhos "Concluídos" e "Com falha" do histórico. */
export const contarHistorico = cards => ({
  concluidos: (cards || []).filter(c => c.completo).length,
  falhas: (cards || []).filter(c => !c.completo && c.falhou && !c.resolvidaPor).length,
});

const ESTADO_SERVIDOR = {
  ocupado: 'Servidor online e ocupado',
  disponivel: 'Servidor online e disponível',
  offline: 'Servidor offline',
  sem_atualizacao: 'Servidor sem atualização recente',
};

export function rotuloServidorUcondo(servidor, cards) {
  if (cards.some(card => card.ativo && card.etapa === 'Aguardando conferência no AutoFast')) {
    return 'Servidor aguardando conferência no AutoFast';
  }
  return ESTADO_SERVIDOR[servidor?.estado] || 'Estado do servidor indisponível';
}

export function envioAwsEmExecucao(cards, servidor) {
  if (servidor?.ocupado_sem_detalhes) return null;
  const ativos = cards.filter(card => card.destinoExecucao === 'aws'
    && card.ativo && card.etapa !== 'Sem atualização do robô');
  return ativos.length === 1 ? ativos[0] : null;
}

export function motivoEsperaUcondo(ativoAws, servidor, destinoExecucao) {
  if (destinoExecucao !== 'aws') return 'Aguardando a disponibilidade do robô.';
  if (ativoAws) return 'Aguardando a conclusão de ' + ativoAws.nome + '. O envio começa automaticamente.';
  if (servidor?.ocupado_sem_detalhes) return 'Servidor ocupado com outro envio. Seu condomínio permanece na fila.';
  return 'Aguardando a disponibilidade do robô.';
}
