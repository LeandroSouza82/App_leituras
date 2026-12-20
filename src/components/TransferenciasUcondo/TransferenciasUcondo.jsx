import { armazenamentoOffline } from '../../services/armazenamentoOffline.js';
import { useEffect, useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { ROBOT_DASHBOARD_URL } from '../../config/publicUrls';
import { Cloud, CloudUpload, Check, AlertTriangle, X } from 'lucide-react';
import { progressoTransferencia, separarHistoricoTransferencias } from '../../services/ucondoTransferModel';
import { useCentralEnviosUcondo } from '../../hooks/useCentralEnviosUcondo';
import { diagnosticarErrosUcondo } from '../../services/ucondoErrorInterpreter';
import { mapaDePessoas, nomeDeQuemEnviou } from '../../utils/autoriaEquipe';
import { continuarEnvioUcondo, retomarEnvioUcondo } from '../../services/ucondoResumeService';
import { responderSugestaoMes } from '../../services/ucondoMesService';
import { responderSubstituicaoUcondo } from '../../services/ucondoTransferService';
import SugestaoMesUcondo from '../SugestaoMesUcondo/SugestaoMesUcondo';
import {
  getDefaultPosition,
  calculateSnapPosition,
  isInsideTarget,
  isValidSavedPosition,
  classificarGesto,
  gerarAssinaturaDispensa,
  devePermanecerDispensada,
  setUcondoStatus
} from '../../utils/ucondoPillUtils';
import { getCurrentMonthKey } from '../../utils/mesLeituras';
import AbasEnvios from './envios/AbasEnvios';
import PainelAgora from './envios/PainelAgora';
import ListaFila from './envios/ListaFila';
import ListaHistorico from './envios/ListaHistorico';
import { classificarEnvios, contarHistorico, pedidosLocaisPendentes, rotuloServidorUcondo } from '../../utils/enviosUcondoApresentacao';
import './TransferenciasUcondo.css';
import './envios/EnviosAbas.css';

const STORAGE_KEY = 'ucondo_pill_pos';
const STORAGE_DISPENSA_KEY = 'ucondo_pill_dispensada_v1';
const TARGET_RADIUS_PADRAO = 26;

// Centro e raio do X de descarte a partir do elemento renderizado (inclui a área segura do Android).
const medirAlvo = (el) => {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
    radius: (el.offsetWidth || rect.width) / 2 || TARGET_RADIUS_PADRAO
  };
};

export default function TransferenciasUcondo({ userId }) {
  const { acoes, locais, remotos, erro, carregado, mais, carregandoMais, atualizando, feedbackCheckpoint } = useCentralEnviosUcondo(userId);
  // Aba do painel (Agora / Na fila / Histórico) e filtro com que o histórico abre.
  const [aba, setAba] = useState('agora');
  const [filtroHistorico, setFiltroHistorico] = useState('todos');
  const [retomandoId, setRetomandoId] = useState(null);
  const [feedbackRetomada, setFeedbackRetomada] = useState(null);
  const [substituicaoEmResposta, setSubstituicaoEmResposta] = useState(null);
  const [avisoConcluido, setAvisoConcluido] = useState(null);

  // Estados da interface flutuante
  const [modalAberto, setModalAberto] = useState(false);
  const [dispensada, setDispensada] = useState(() => {
    try {
      const raw = armazenamentoOffline.getItem(STORAGE_DISPENSA_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      const periodoAtual = getCurrentMonthKey();
      return devePermanecerDispensada({
        assinaturaSalva: parsed,
        envios: [],
        periodoAtual,
        carregado: false
      });
    } catch {
      return false;
    }
  });
  const [showTarget, setShowTarget] = useState(false);
  const [isOverTarget, setIsOverTarget] = useState(false);

  // Refs de controle de DOM e gestos
  const pillRef = useRef(null);
  const targetRef = useRef(null);
  const fecharBtnRef = useRef(null);
  const dialogRef = useRef(null);
  const avisoConcluidoRef = useRef(null);
  const pillBtnRef = useRef(null);

  const abertoEmRef = useRef(0);
  const overlayPointerDownRef = useRef(false);
  // Cópia em memória da preferência visual: garante o descarte na sessão atual mesmo se o localStorage falhar.
  const assinaturaMemoriaRef = useRef(null);
  const todosRef = useRef([]);
  const retomandoRef = useRef(false);

  const posRef = useRef({ x: 0, y: 0 });

  const dragState = useRef({
    pointerId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    startPillX: 0,
    startPillY: 0,
    isDragging: false,
    isHolding: false,
    holdTimer: null,
    isInsideTarget: false,
    hasVibratedInside: false
  });

  // Processamento dos dados de transferência
  const remotosIds = new Set(remotos.pedidos.map(p => p.id));
  const continuaveis = new Set(remotos.continuaveis);
  const nomesEquipe = mapaDePessoas(remotos.pessoas);
  const cards = remotos.pedidos.map(p => {
    const lote = remotos.lotes.find(l => l.id === p.solicitacao_id);
    const progresso = progressoTransferencia(p, remotos.trabalhos, lote,
      Date.now(), remotos.confirmacoes?.filter(c => c.transferencia_id === p.id));
    const historico = remotos.diagnosticos?.find(d => d.transferencia_id === p.id);
    const ultimo = remotos.trabalhos.find(t => p.trabalhos_ids?.includes(t.id) && t.erro_mensagem);
    const diagnostico = diagnosticarErrosUcondo({ eventos: historico?.eventos,
      ultimo: { mensagem: ultimo?.erro_mensagem || p.mensagem, servico: ultimo?.servico } });
    const resolvidaPor = historico?.resolvida_por || null;
    const nomeAutor = id => id === userId ? 'você' : nomesEquipe.get(id) || 'outra pessoa da equipe';
    return {
    id: p.id,
    nome: p.condominio_nome,
    periodo: p.periodo,
    criadoEm: p.created_at,
    condominioId: p.condominio_id,
    servicos: p.servicos || [],
    ...progresso,
    destinoExecucao: lote?.destino_execucao || (p.status === 'aguardando' ? 'aws' : null),
    // A tentativa corrigida confirma seu próprio manifesto e mantém a falha anterior auditável.
    completo: progresso.completo && !resolvidaPor,
    falhou: progresso.falhou || Boolean(resolvidaPor),
    podeContinuar: !resolvidaPor && continuaveis.has(p.id),
    exigeConferencia: !resolvidaPor && (progresso.exigeConferencia || Boolean(diagnostico?.exigeConferencia)),
    bloqueiaRetomada: progresso.bloqueiaRetomada || Boolean(resolvidaPor || diagnostico?.exigeConferencia),
    diagnostico,
    resolvidaPor,
    unidadeCorrigida: historico?.unidade_corrigida || null,
    autoresColeta: [...new Set((historico?.autores_coleta || []).map(nomeAutor))],
    responsavelConclusao: historico?.concluido_por ? nomeAutor(historico.concluido_por) : null,
    sugestaoMes: (remotos.sugestoesMes || []).find(s => s.transferencia_id === p.id) || null,
    substituicao: remotos.substituicoes?.find(s => s.transferencia_id === p.id
      && Date.parse(s.expira_em) > Date.now()) || null,
    erroPedido: diagnostico?.atual.original,
    enviadoPor: nomeDeQuemEnviou(p, userId, nomesEquipe) || 'você',
    remoto: true,
    solicitacaoId: p.solicitacao_id,
    trabalhosIds: p.trabalhos_ids || [],
    // Id local do mesmo pedido antes da confirmação no servidor (não conta como pedido novo)
    aliases: locais.filter(l => l.serverId === p.id).map(l => l.id),
    };
  });
  const locaisPendentes = pedidosLocaisPendentes(locais, remotosIds, carregado).map(p => ({
    id: p.id,
    aliases: p.serverId ? [p.serverId] : [],
    nome: p.nome,
    periodo: p.periodo,
    total: p.itens.length,
    servicos: p.servicos,
    criadoEm: p.createdAt,
    sincronizadas: p.sincronizadas,
    completo: false,
    falhou: Boolean(p.erro),
    remoto: false,
    percentual: Math.min(99, Math.floor(p.sincronizadas * 100 / p.itens.length)),
    etapa: p.erro ? 'Precisa de atenção' : p.serverId ? 'Recebido pelo servidor' : 'Sincronizando com o servidor',
    detalhe: p.erro || (p.serverId ? 'O robô pode continuar na AWS. Aguardando o estado atualizado.'
      : 'Você pode continuar as leituras. Mantenha o app com internet até o servidor confirmar o recebimento.')
  }));

  const todos = [...locaisPendentes, ...cards];
  const concluidos = todos.filter(p => p.completo);
  const { atuais, historico } = separarHistoricoTransferencias(cards);
  const emAberto = [...locaisPendentes, ...atuais].sort((a,b) => Number(!a.atualizadoEm) - Number(!b.atualizadoEm));
  const abas = classificarEnvios(emAberto.concat(historico));
  // Pílula e menu lateral: só o que está nas abas Agora e Na fila (falha antiga fica no histórico).
  const ativos = emAberto.filter(card => abas.agora.includes(card) || abas.fila.includes(card));
  const temSubstituicao = ativos.some(card => card.substituicao);
  const responderSubstituicao = async (pedido, aceitar) => {
    if (substituicaoEmResposta) return;
    setSubstituicaoEmResposta(pedido.trabalho_id);
    setFeedbackRetomada(null);
    try {
      await responderSubstituicaoUcondo(userId, pedido, aceitar);
      setFeedbackRetomada({
        tipo: 'sucesso',
        texto: aceitar ? 'Substituição autorizada. O robô vai confirmar as leituras e enviar as fotos.'
          : 'Substituição recusada. Os lançamentos existentes foram preservados.',
      });
    } catch (e) {
      setFeedbackRetomada({ tipo: 'erro', texto: e.message || 'Não foi possível registrar a resposta.' });
    } finally {
      await acoes.current.atualizar?.();
      setSubstituicaoEmResposta(null);
    }
  };

  const temErroGeral = Boolean(erro) || ativos.some(a => a.falhou);
  todosRef.current = todos;

  // Notifica ouvintes globais (SideMenu) e avalia persistência da dispensa
  useEffect(() => {
    setUcondoStatus({ ativosCount: ativos.length, temErro: temErroGeral || temSubstituicao });

    let assinaturaSalva = null;
    try {
      const raw = armazenamentoOffline.getItem(STORAGE_DISPENSA_KEY);
      if (raw) assinaturaSalva = JSON.parse(raw);
    } catch {}
    if (!assinaturaSalva) assinaturaSalva = assinaturaMemoriaRef.current;

    if (!assinaturaSalva) {
      setDispensada(false);
      return;
    }

    // Ocultar é preferência visual: envio ativo, com erro ou com progresso novo não reexibe;
    // só um pedido realmente novo ou a virada do mês.
    const deveOcultar = devePermanecerDispensada({
      assinaturaSalva,
      envios: todos,
      periodoAtual: getCurrentMonthKey(),
      carregado
    });

    if (!deveOcultar) {
      if (carregado || !assinaturaSalva?.itens) {
        try { armazenamentoOffline.removeItem(STORAGE_DISPENSA_KEY); } catch {}
        assinaturaMemoriaRef.current = null;
      }
      setDispensada(false);
    } else {
      setDispensada(true);
    }
  }, [todos, ativos.length, temErroGeral, carregado]);

  // Listener para abertura remota do modal (ex.: clique no item do SideMenu)
  useEffect(() => {
    const onAbrirRemoto = () => {
      abertoEmRef.current = Date.now();
      setModalAberto(true);
    };
    window.addEventListener('abrir_envios_ucondo', onAbrirRemoto);
    return () => window.removeEventListener('abrir_envios_ucondo', onAbrirRemoto);
  }, []);

  // Salvar dispensa com persistência segura
  const dispensarComAssinatura = useCallback(() => {
    const assinatura = gerarAssinaturaDispensa({ envios: todosRef.current, periodo: getCurrentMonthKey() });
    assinaturaMemoriaRef.current = assinatura;
    try {
      armazenamentoOffline.setItem(STORAGE_DISPENSA_KEY, JSON.stringify(assinatura));
    } catch {}
    setDispensada(true);
  }, []);

  // Inicialização e recuperação de posição da pílula
  const aplicarPosicao = useCallback((pos, animar = false) => {
    posRef.current = pos;
    if (pillRef.current) {
      pillRef.current.style.transition = animar
        ? 'transform 180ms cubic-bezier(0.2, 0.9, 0.3, 1), opacity 180ms ease-out'
        : 'none';
      pillRef.current.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
      pillRef.current.style.opacity = '1';
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let posInicial = null;
    try {
      const salvo = armazenamentoOffline.getItem(STORAGE_KEY);
      if (salvo) {
        const parsed = JSON.parse(salvo);
        if (isValidSavedPosition(parsed, { windowWidth: window.innerWidth, windowHeight: window.innerHeight })) {
          posInicial = parsed;
        }
      }
    } catch {}

    if (!posInicial) {
      posInicial = getDefaultPosition({
        windowWidth: window.innerWidth,
        windowHeight: window.innerHeight,
        pillWidth: pillRef.current?.offsetWidth || 150,
        pillHeight: pillRef.current?.offsetHeight || 38
      });
    }

    aplicarPosicao(posInicial);

    const onResize = () => {
      const pillWidth = pillRef.current?.offsetWidth || 150;
      const pillHeight = pillRef.current?.offsetHeight || 38;
      const reajustado = calculateSnapPosition({
        x: posRef.current.x,
        y: posRef.current.y,
        pillWidth,
        pillHeight,
        windowWidth: window.innerWidth,
        windowHeight: window.innerHeight
      });
      aplicarPosicao(reajustado);
    };

    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [aplicarPosicao]);

  // Gestos Pointer Events na pílula
  // O alvo é medido no elemento renderizado, então acompanha bottom + env(safe-area-inset-bottom).
  const estaSobreAlvo = (pillX, pillY) => {
    const pillWidth = pillRef.current?.offsetWidth || 150;
    const pillHeight = pillRef.current?.offsetHeight || 38;
    const alvo = medirAlvo(targetRef.current) || {
      x: window.innerWidth / 2,
      y: window.innerHeight - 85 - TARGET_RADIUS_PADRAO,
      radius: TARGET_RADIUS_PADRAO
    };
    return isInsideTarget({
      pillX,
      pillY,
      pillWidth,
      pillHeight,
      targetX: alvo.x,
      targetY: alvo.y,
      targetRadius: alvo.radius,
      thresholdMargin: 48
    });
  };

  const onPointerDown = (e) => {
    if (e.button !== 0) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const state = dragState.current;
    state.pointerId = e.pointerId;
    state.startX = e.clientX;
    state.startY = e.clientY;
    state.startTime = Date.now();
    state.startPillX = posRef.current.x;
    state.startPillY = posRef.current.y;
    state.isDragging = false;
    state.isHolding = false;
    state.isInsideTarget = false;
    state.hasVibratedInside = false;

    if (pillRef.current) {
      pillRef.current.style.transition = 'none';
    }

    state.holdTimer = setTimeout(() => {
      state.isHolding = true;
      setShowTarget(true);
      try { navigator?.vibrate?.(15); } catch {}
    }, 350);
  };

  const onPointerMove = (e) => {
    const state = dragState.current;
    if (state.pointerId !== e.pointerId) return;

    const deltaX = e.clientX - state.startX;
    const deltaY = e.clientY - state.startY;
    const dist = Math.hypot(deltaX, deltaY);

    if (dist > 10) {
      if (state.holdTimer) {
        clearTimeout(state.holdTimer);
        state.holdTimer = null;
      }
      state.isDragging = true;
      setShowTarget(true);
    }

    if (state.isDragging || state.isHolding) {
      const currentX = state.startPillX + deltaX;
      const currentY = state.startPillY + deltaY;

      const inside = estaSobreAlvo(currentX, currentY);

      state.isInsideTarget = inside;

      if (inside && !state.hasVibratedInside) {
        state.hasVibratedInside = true;
        setIsOverTarget(true);
        try { navigator?.vibrate?.(15); } catch {}
      } else if (!inside && state.hasVibratedInside) {
        state.hasVibratedInside = false;
        setIsOverTarget(false);
      }

      if (pillRef.current) {
        const scale = inside ? 0.85 : 1;
        pillRef.current.style.transform = `translate3d(${currentX}px, ${currentY}px, 0) scale(${scale})`;
      }
    }
  };

  const onPointerUp = (e) => {
    const state = dragState.current;
    if (state.pointerId !== e.pointerId) return;

    if (state.holdTimer) {
      clearTimeout(state.holdTimer);
      state.holdTimer = null;
    }

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    const deltaX = e.clientX - state.startX;
    const deltaY = e.clientY - state.startY;
    const distancia = Math.hypot(deltaX, deltaY);
    const duracaoMs = Date.now() - state.startTime;

    const gesto = classificarGesto({
      distancia,
      duracaoMs,
      isHolding: state.isHolding,
      limiteDistancia: 10,
      limiteDuracao: 350
    });

    setShowTarget(false);
    setIsOverTarget(false);
    state.pointerId = null;

    if (gesto === 'toque') {
      try { e.preventDefault(); } catch {}
      abertoEmRef.current = Date.now();
      setModalAberto(true);
      return;
    }

    // Arrastou ou segurou: NUNCA abre modal.
    // Decide pela posição final do gesto (pointerup), não apenas pelo último pointermove.
    const soltouNoAlvo = estaSobreAlvo(state.startPillX + deltaX, state.startPillY + deltaY);
    state.isInsideTarget = false;
    state.hasVibratedInside = false;
    if (soltouNoAlvo) {
      if (pillRef.current) {
        const alvo = medirAlvo(targetRef.current);
        const pillW = pillRef.current.offsetWidth;
        const pillH = pillRef.current.offsetHeight;
        const targetX = (alvo ? alvo.x : window.innerWidth / 2) - pillW / 2;
        const targetY = (alvo ? alvo.y : window.innerHeight - 85 - TARGET_RADIUS_PADRAO) - pillH / 2;
        pillRef.current.style.transition = 'transform 180ms ease-out, opacity 180ms ease-out';
        pillRef.current.style.transform = `translate3d(${targetX}px, ${targetY}px, 0) scale(0)`;
        pillRef.current.style.opacity = '0';
      }
      setTimeout(() => {
        dispensarComAssinatura();
      }, 180);
      return;
    }

    // Soltou fora do alvo: Snap na borda lateral mais próxima
    const finalX = state.startPillX + deltaX;
    const finalY = state.startPillY + deltaY;

    const pillWidth = pillRef.current?.offsetWidth || 150;
    const pillHeight = pillRef.current?.offsetHeight || 38;

    const snapped = calculateSnapPosition({
      x: finalX,
      y: finalY,
      pillWidth,
      pillHeight,
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight
    });

    aplicarPosicao(snapped, true);

    try {
      armazenamentoOffline.setItem(STORAGE_KEY, JSON.stringify(snapped));
    } catch {}
  };

  const onPointerCancel = () => {
    const state = dragState.current;
    if (state.holdTimer) {
      clearTimeout(state.holdTimer);
      state.holdTimer = null;
    }
    setShowTarget(false);
    setIsOverTarget(false);
    state.pointerId = null;
    aplicarPosicao(posRef.current, true);
  };

  // Tratamento de botão voltar, tecla Escape e foco no Modal
  const fecharModal = useCallback(() => {
    if (avisoConcluidoRef.current?.open) {
      avisoConcluidoRef.current.close();
      return;
    }
    setModalAberto(false);
  }, []);

  const ocultarAteProximoEnvio = useCallback(() => {
    setModalAberto(false);
    dispensarComAssinatura();
  }, [dispensarComAssinatura]);

  const abrirAutoFast = useCallback(() => { Browser.open({ url: ROBOT_DASHBOARD_URL }); }, []);

  const handleRetomarEnvio = useCallback(async (card) => {
    if (retomandoRef.current || (!card.falhou && !card.podeContinuar) || card.completo || card.bloqueiaRetomada) return;
    const continuar = !card.falhou && card.podeContinuar;
    retomandoRef.current = true;
    setRetomandoId(card.id);
    setFeedbackRetomada(null);
    try {
      const acao = continuar ? continuarEnvioUcondo : retomarEnvioUcondo;
      const res = await acao({ userId, card });
      if (res.modo === 'concluido') {
        setAvisoConcluido({ nome: card.nome, periodo: card.periodo });
        setFiltroHistorico('concluidos');
        setAba('historico');
      } else {
        setFeedbackRetomada({ tipo: 'sucesso', texto: res.mensagem });
      }
      await acoes.current.atualizar?.();
    } catch (e) {
      setFeedbackRetomada({ tipo: 'erro', texto: e?.message || (continuar
        ? 'Não foi possível continuar o envio.' : 'Não foi possível retomar o envio.') });
      await acoes.current.atualizar?.();
    } finally {
      retomandoRef.current = false;
      setRetomandoId(null);
    }
  }, [userId]);

  // Resposta à pergunta "mês já lançado; lançar no seguinte?". Ao aceitar, o servidor
  // muda o mês dos trabalhos e o envio é retomado pelo mesmo fluxo do botão.
  const handleResponderMes = useCallback(async (card, { aceitar, sempre }) => {
    if (retomandoRef.current) return;
    retomandoRef.current = true;
    setRetomandoId(card.id);
    setFeedbackRetomada(null);
    try {
      await responderSugestaoMes({ userId, sugestaoId: card.sugestaoMes?.id, aceitar, sempre });
      if (aceitar && (card.falhou || card.podeContinuar)) {
        const acao = !card.falhou && card.podeContinuar ? continuarEnvioUcondo : retomarEnvioUcondo;
        const res = await acao({ userId, card });
        setFeedbackRetomada({ tipo: 'sucesso', texto: res.mensagem });
      }
    } finally {
      retomandoRef.current = false;
      setRetomandoId(null);
      await acoes.current.atualizar?.();
    }
  }, [userId]);

  useEffect(() => {
    const dialog = avisoConcluidoRef.current;
    if (avisoConcluido && dialog && !dialog.open) dialog.showModal();
  }, [avisoConcluido, modalAberto]);

  useEffect(() => {
    if (!modalAberto) {
      if (pillBtnRef.current && pillBtnRef.current.isConnected) {
        pillBtnRef.current.focus();
      }
      return;
    }

    const focoAnterior = document.activeElement;
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    fecharBtnRef.current?.focus();

    const onKeyDown = (event) => {
      if (avisoConcluidoRef.current?.open) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        fecharModal();
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focaveis = [...dialogRef.current.querySelectorAll('button:not([disabled]), a[href], summary, [tabindex="0"]')].filter(el => el.offsetParent !== null);
      const primeiro = focaveis[0];
      const ultimo = focaveis.at(-1);
      if (event.shiftKey && document.activeElement === primeiro) {
        event.preventDefault();
        ultimo?.focus();
      } else if (!event.shiftKey && document.activeElement === ultimo) {
        event.preventDefault();
        primeiro?.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);

    let saiu = false, backListener;
    if (Capacitor.isNativePlatform()) {
      CapacitorApp.addListener('backButton', () => fecharModal()).then(listener => {
        if (saiu) listener.remove();
        else backListener = listener;
      });
    }

    return () => {
      saiu = true;
      backListener?.remove();
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = overflowAnterior;
      if (focoAnterior && focoAnterior.isConnected) focoAnterior.focus();
    };
  }, [modalAberto, fecharModal]);

  // Se não há transferências nem pílula visível e o modal não está aberto, nada é renderizado
  const exibirPilula = temSubstituicao || (todos.length > 0 && !dispensada);

  // Os envios chegam depois da montagem inicial: posiciona também a pílula
  // quando ela aparece após o polling ou volta a ser exibida.
  useEffect(() => {
    if (!exibirPilula || !pillRef.current) return;
    aplicarPosicao(calculateSnapPosition({
      ...posRef.current,
      pillWidth: pillRef.current.offsetWidth,
      pillHeight: pillRef.current.offsetHeight,
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight
    }));
  }, [exibirPilula, aplicarPosicao]);
  if (!exibirPilula && !modalAberto) return null;

  // Informações para a pílula
  const temAtivos = ativos.length > 0;
  const itemAtivoPrincipal = temAtivos ? ativos[0] : null;
  const percentualPrincipal = itemAtivoPrincipal ? itemAtivoPrincipal.percentual : 100;
  const maisAtivosContagem = ativos.length > 1 ? ` +${ativos.length - 1}` : '';

  let pillTexto = '';
  let pillAriaLabel = '';
  let PillIcon = Cloud;
  let pillClasse = 'ucondo-pill';

  if (temSubstituicao) {
    pillClasse += ' ucondo-pill-alerta';
    PillIcon = AlertTriangle;
    pillTexto = 'uCondo • Confirmar substituição';
    pillAriaLabel = 'Envio ao uCondo aguardando autorização para substituir leituras';
  } else if (temErroGeral) {
    pillClasse += ' ucondo-pill-alerta';
    PillIcon = AlertTriangle;
    if (temAtivos) {
      pillTexto = `uCondo • ${percentualPrincipal}%${maisAtivosContagem}`;
      pillAriaLabel = `Envios para o uCondo com atenção necessária, ${percentualPrincipal}%, toque para abrir`;
    } else {
      pillTexto = `uCondo • Atenção`;
      pillAriaLabel = `Envios para o uCondo com atenção necessária, toque para abrir`;
    }
  } else if (temAtivos) {
    PillIcon = CloudUpload;
    pillTexto = `uCondo • ${percentualPrincipal}%${maisAtivosContagem}`;
    pillAriaLabel = `Envios para o uCondo, ${percentualPrincipal}%, toque para abrir`;
  } else {
    PillIcon = Check;
    pillClasse += ' ucondo-pill-concluido';
    pillTexto = `uCondo • ${concluidos.length} concluído(s)`;
    pillAriaLabel = `Envios para o uCondo, ${concluidos.length} concluído(s), toque para abrir`;
  }

  return createPortal(
    <>
      {/* Pílula flutuante (apenas se houver envios e não estiver dispensada) */}
      {exibirPilula && (
        <button
          ref={(el) => {
            pillRef.current = el;
            pillBtnRef.current = el;
          }}
          type="button"
          className={pillClasse}
          aria-label={pillAriaLabel}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <span className="ucondo-pill-content">
            <PillIcon size={16} aria-hidden="true" className="ucondo-pill-icone" />
            <span className="ucondo-pill-label">{pillTexto}</span>
          </span>
          {temAtivos && (
            <span className="ucondo-pill-progresso-trilho" aria-hidden="true">
              <span
                className="ucondo-pill-progresso-barra"
                style={{ width: `${percentualPrincipal}%` }}
              />
            </span>
          )}
        </button>
      )}

      {/* Alvo circular "X" de descarte */}
      <div
        ref={targetRef}
        className={`ucondo-dismiss-target ${showTarget ? 'ativo' : ''} ${isOverTarget ? 'hover' : ''}`}
        aria-hidden="true"
      >
        <X size={24} />
      </div>

      {/* Modal com o card completo original (ou estado vazio se aberto pelo menu sem envios) */}
      {modalAberto && (
        <div
          className="ucondo-modal-overlay"
          onPointerDown={(e) => {
            overlayPointerDownRef.current = (e.target === e.currentTarget);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && overlayPointerDownRef.current) {
              if (Date.now() - abertoEmRef.current > 250) {
                fecharModal();
              }
            }
          }}
        >
          <section
            ref={dialogRef}
            className="ucondo-modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ucondo-modal-titulo"
          >
            <header className="ucondo-transferencias-titulo">
              <CloudUpload size={20} aria-hidden="true" />
              <strong id="ucondo-modal-titulo">Envios para o uCondo</strong>
              <button
                ref={fecharBtnRef}
                type="button"
                className="ucondo-modal-fechar"
                onClick={fecharModal}
                aria-label="Fechar painel de envios"
              >
                <X size={20} />
              </button>
            </header>

            <div className="envios-painel">
              <button type="button" className="envios-btn envios-btn--secundario" disabled={atualizando}
                onClick={() => acoes.current.checkpoint?.()}>
                {atualizando ? 'Consultando checkpoint…' : 'Atualizar checkpoint'}
              </button>
              <p className="envios-ajuda">{rotuloServidorUcondo(remotos.servidor, abas.agora)}</p>
              {feedbackCheckpoint && <p className="envios-ajuda" role="status">{feedbackCheckpoint}</p>}
              {erro && <p className="ucondo-transferencia-aviso" role="status">{erro}</p>}
            </div>
            {todos.length === 0 && !mais ? (
              <div className="ucondo-modal-vazio">
                <Cloud size={34} className="ucondo-icone-vazio" aria-hidden="true" />
                <p>Nenhum envio ainda</p>
              </div>
            ) : (
              <>
                <AbasEnvios aba={aba} onTrocar={setAba} totalFila={abas.fila.length} />

                {feedbackRetomada && (
                  <p className={`ucondo-retomada-feedback ${feedbackRetomada.tipo}`} role="status">
                    {feedbackRetomada.texto}
                  </p>
                )}

                {aba === 'agora' && (
                  <PainelAgora
                    itens={abas.agora}
                    agora={Date.now()}
                    contagemHistorico={contarHistorico(abas.historico)}
                    retomandoId={retomandoId}
                    onRetomar={handleRetomarEnvio}
                    onConferir={abrirAutoFast}
                    substituicaoEmResposta={substituicaoEmResposta}
                    onResponderSubstituicao={responderSubstituicao}
                    renderSugestao={card => (
                      <SugestaoMesUcondo nome={card.nome} sugestao={card.sugestaoMes}
                        ocupado={retomandoId !== null}
                        onResponder={(resposta) => handleResponderMes(card, resposta)} />
                    )}
                    onVerHistorico={filtro => { setFiltroHistorico(filtro); setAba('historico'); }}
                  />
                )}
                {aba === 'fila' && <ListaFila itens={abas.fila} agora={abas.agora} servidor={remotos.servidor} />}
                {aba === 'historico' && (
                  <ListaHistorico
                    key={filtroHistorico}
                    itens={abas.historico}
                    filtroInicial={filtroHistorico}
                    temMais={mais}
                    carregandoMais={carregandoMais}
                    onMais={() => acoes.current.mais?.()}
                    agora={Date.now()}
                    retomandoId={retomandoId}
                    onRetomar={handleRetomarEnvio}
                    onConferir={abrirAutoFast}
                  />
                )}

                <footer className="ucondo-modal-rodape">
                  <button
                    type="button"
                    className="ucondo-btn-ocultar"
                    onClick={ocultarAteProximoEnvio}
                  >
                    Esconder até o próximo envio
                  </button>
                </footer>
              </>
            )}
            {avisoConcluido && (
              <dialog
                ref={avisoConcluidoRef}
                className="ucondo-aviso-concluido"
                aria-labelledby="ucondo-aviso-concluido-titulo"
                aria-describedby="ucondo-aviso-concluido-mensagem"
                onClose={() => {
                  setAvisoConcluido(null);
                  fecharBtnRef.current?.focus();
                }}
              >
                <h2 id="ucondo-aviso-concluido-titulo">Envio já concluído</h2>
                <p id="ucondo-aviso-concluido-mensagem">
                  {avisoConcluido.nome} · {avisoConcluido.periodo} já foi concluído no uCondo.
                </p>
                <button type="button" onClick={() => avisoConcluidoRef.current?.close()}>OK</button>
              </dialog>
            )}
          </section>
        </div>
      )}
    </>,
    document.body
  );
}
