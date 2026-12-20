import { useEffect, useRef, useState } from 'react';
import { confirmarEtapasTrabalho, lerEnvios } from '../services/ucondoTransferModel';
import { interpretarErroUcondo } from '../services/ucondoErrorInterpreter';
import { armazenamentoOffline } from '../services/armazenamentoOffline';
import { exigirContaOffline } from '../services/offlineQueueStorage';
import { consultarEnviosUcondo, processarEnviosUcondo } from '../services/ucondoTransferService';

const vazio = { pedidos: [], trabalhos: [], lotes: [] };
const CHAVE_CACHE = 'central_envios_ucondo_v1';
const mesclar = (a, b, chave = item => item.id) =>
  [...new Map([...(a || []), ...(b || [])].map(item => [chave(item), item])).values()];
const combinar = (atual, novo) => ({
  ...atual, ...novo,
  pedidos: mesclar(atual.pedidos, novo.pedidos),
  trabalhos: mesclar(atual.trabalhos, novo.trabalhos),
  lotes: mesclar(atual.lotes, novo.lotes),
  confirmacoes: mesclar(atual.confirmacoes, novo.confirmacoes, item => item.transferencia_id + ':' + item.servico),
  diagnosticos: mesclar(atual.diagnosticos, novo.diagnosticos, item => item.transferencia_id),
  sugestoesMes: mesclar(atual.sugestoesMes, novo.sugestoesMes),
  continuaveis: [...new Set([...(atual.continuaveis || []), ...(novo.continuaveis || [])])],
});

const assinatura = estado => JSON.stringify([
  estado.pedidos.map(p => [p.id, p.status, p.trabalhos_ids]).sort(),
  estado.trabalhos.map(t => [t.id, t.status, t.heartbeat_at, t.finalizado_em, confirmarEtapasTrabalho(t)]).sort(),
  estado.lotes.map(l => [l.id, l.status]).sort(),
  estado.confirmacoes?.map(c => [c.transferencia_id, c.servico, c.externas, c.dispensadas]).sort(),
  estado.diagnosticos?.map(d => [d.transferencia_id, d.eventos.length, d.resolvida_por]).sort(),
  estado.substituicoes?.map(s => [s.trabalho_id, s.criado_em]).sort(),
  estado.servidor,
]);

export function useCentralEnviosUcondo(userId) {
  const [locais, setLocais] = useState([]);
  const [remotos, setRemotos] = useState(vazio);
  const [erro, setErro] = useState('');
  const [carregado, setCarregado] = useState(false);
  const [mais, setMais] = useState(false);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [atualizando, setAtualizando] = useState(false);
  const [feedbackCheckpoint, setFeedbackCheckpoint] = useState(null);
  const acoes = useRef({});

  useEffect(() => {
    let encerrado = false;
    let emAndamento = null;
    let paginaEmAndamento = false;
    let checkpointEmAndamento = false;
    let cursorHistorico;
    let historico = vazio;
    let principal = vazio;
    let paginasCarregadas = false;
    let cacheSalvo;
    try {
      exigirContaOffline(userId);
      cacheSalvo = armazenamentoOffline.getItem(CHAVE_CACHE);
      const cache = JSON.parse(cacheSalvo || 'null');
      if (cache?.userId === userId && Array.isArray(cache.estado?.pedidos)) {
        principal = cache.estado;
        setRemotos(principal);
        setCarregado(true);
        setErro('Exibindo a última consulta disponível no aparelho.');
      }
    } catch { /* O estado do servidor continua sendo a fonte da central. */ }

    const lerLocais = () => {
      try { if (!encerrado) setLocais(lerEnvios(userId)); }
      catch (e) { if (!encerrado) setErro(e.message); }
    };

    const consultar = async ({ enviar, manual }) => {
      try {
        if (enviar) {
          try { await processarEnviosUcondo(userId); }
          catch { /* A consulta de estado também atende contas com um pedido local pendente. */ }
        }
        const estado = await consultarEnviosUcondo(userId, {
          transferenciasExtras: manual ? historico.pedidos.map(p => p.id) : [],
        });
        if (encerrado) return null;
        const mudou = manual && assinatura(combinar(historico, principal)) !== assinatura(combinar(historico, estado));
        const anteriores = new Map([...historico.trabalhos, ...principal.trabalhos].map(t => [t.id, t]));
        const minimizarErro = mensagem => interpretarErroUcondo({ mensagem })?.original || null;
        principal = {
          ...estado,
          pedidos: estado.pedidos.map(p => ({ ...p, mensagem: minimizarErro(p.mensagem) })),
          trabalhos: estado.trabalhos.map(t => {
            const anterior = anteriores.get(t.id);
            const prova = confirmarEtapasTrabalho(t);
            const contagens = anterior?.contagensConfirmadas;
            return { ...t, erro_mensagem: minimizarErro(t.erro_mensagem), resultado_mensagem: minimizarErro(t.resultado_mensagem),
              contagensConfirmadas: {
                leituras: Math.max(prova.leituras || 0, contagens?.leituras || 0),
                fotos: Math.max(prova.fotos || 0, contagens?.fotos || 0),
              } };
          }),
          diagnosticos: estado.diagnosticos.map(d => ({
            ...d, eventos: d.eventos.map(e => ({ ...e, mensagem: minimizarErro(e.mensagem) })),
          })),
        };
        try {
          exigirContaOffline(userId);
          // Keep the first page and active transfers only. Detailed logs reload online.
          const cache = JSON.stringify({ userId, estado: { ...principal, diagnosticos: [], substituicoes: [], servidor: null } });
          if (!manual && cache !== cacheSalvo) {
            armazenamentoOffline.setItem(CHAVE_CACHE, cache);
            cacheSalvo = cache;
          }
        } catch { /* Quota do cache não interfere na consulta nem na fila offline. */ }
        if (!paginasCarregadas) cursorHistorico = estado.cursor;
        if (manual) {
          // Revalida também as páginas já abertas, sob as permissões atuais.
          const idsHistoricos = new Set(historico.pedidos.map(p => p.id));
          historico = { ...vazio, ...principal, pedidos: principal.pedidos.filter(p => idsHistoricos.has(p.id)) };
        }
        setMais(Boolean(cursorHistorico));
        setRemotos(combinar(historico, principal));
        setErro('');
        setCarregado(true);
        return { momento: new Date(), mudou };
      } catch {
        if (!encerrado) setErro('Sem atualização do servidor. As últimas contagens foram mantidas.');
        return null;
      } finally { lerLocais(); }
    };

    const iniciar = opcoes => {
      if (encerrado || emAndamento) return emAndamento;
      emAndamento = consultar(opcoes).finally(() => { emAndamento = null; });
      return emAndamento;
    };
    const polling = () => {
      if (!checkpointEmAndamento) void iniciar({ enviar: true });
    };

    acoes.current = {
      atualizar: async () => {
        if (emAndamento) await emAndamento;
        return iniciar({ enviar: false });
      },
      checkpoint: async () => {
        if (checkpointEmAndamento) return;
        checkpointEmAndamento = true;
        setAtualizando(true);
        setFeedbackCheckpoint(null);
        try {
          if (emAndamento) await emAndamento;
          const resultado = await iniciar({ enviar: false, manual: true });
          if (!encerrado) setFeedbackCheckpoint(resultado
            ? (resultado.mudou ? 'Checkpoint consultado às ' : 'Sem informações mais recentes. Consultado às ')
              + resultado.momento.toLocaleTimeString('pt-BR')
            : 'Não foi possível consultar o checkpoint. O último estado confirmado continua disponível.');
        } finally {
          checkpointEmAndamento = false;
          if (!encerrado) setAtualizando(false);
        }
      },
      mais: async () => {
        if (paginaEmAndamento || !cursorHistorico) return;
        paginaEmAndamento = true;
        setCarregandoMais(true);
        try {
          const pagina = await consultarEnviosUcondo(userId, { cursor: cursorHistorico });
          if (encerrado) return;
          paginasCarregadas = true;
          cursorHistorico = pagina.cursor;
          historico = combinar(historico, pagina);
          setMais(Boolean(cursorHistorico));
          setRemotos(combinar(historico, principal));
          setErro('');
        } catch {
          if (!encerrado) setErro('Não foi possível carregar a próxima página do histórico.');
        } finally {
          paginaEmAndamento = false;
          if (!encerrado) setCarregandoMais(false);
        }
      },
    };

    lerLocais();
    polling();
    const timer = setInterval(polling, 5000);
    window.addEventListener('envios_ucondo_atualizados', lerLocais);
    window.addEventListener('online', polling);
    return () => {
      encerrado = true;
      acoes.current = {};
      clearInterval(timer);
      window.removeEventListener('envios_ucondo_atualizados', lerLocais);
      window.removeEventListener('online', polling);
    };
  }, [userId]);

  return { acoes, locais, remotos, erro, carregado, mais, carregandoMais, atualizando, feedbackCheckpoint };
}
