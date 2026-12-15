import { useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { armazenamentoOffline } from '../services/armazenamentoOffline.js';
import {
  alternarStatusLeitura,
  atualizarCondominio,
  buscarCondominios,
  deletarCondominio,
  salvarCondominio,
} from '../services/condominioService';
import { NotificationService } from '../services/notificationService';
import { useDataLeituras } from './useDataLeituras';
import { lerFilaPersistida, gravarFilaPersistida, exigirContaOffline, contaOfflineAtiva, donoDoItem } from '../services/offlineQueueStorage';
import { getCurrentMonthKey, leiturasParaMes } from '../utils/mesLeituras';
import { cicloMensalService } from '../services/cicloMensalService';
import { calcularTotalFaturado } from '../utils/faturamento';
import { aplicarServicosImportadosPendentes } from '../services/servicosImportadosQueue';
import { protegerValoresNoCache } from '../utils/valorCondominio';
import { mesclarStatusRemoto } from '../utils/autoriaEquipe';

// Atualização leve do status (verde) e de quem concluiu, sem recarregar a lista.
const INTERVALO_MINIMO_STATUS_MS = 30 * 1000;
const INTERVALO_PERIODICO_STATUS_MS = 2 * 60 * 1000;

// Extrai o primeiro número de um texto de dia (ex: "7 a 10" → 7, "Variado" → null)
const extrairNumeroDia = (diaTexto) => {
  if (!diaTexto) return null;
  const numeroString = String(diaTexto).match(/\d+/)?.[0];
  return numeroString ? Number.parseInt(numeroString, 10) : null;
};

const pendenciasDaConta = () => {
  try {
    const fila = lerFilaPersistida('pendencias_offline');
    const owner = contaOfflineAtiva();
    return owner ? fila.filter(item => donoDoItem(item) === owner) : [];
  } catch (error) {
    console.warn('Erro ao ler marcações offline', error);
    return [];
  }
};

const aplicarMesAtual = (dados, mesReferencia) => {
  const pendencias = pendenciasDaConta();
  return leiturasParaMes(aplicarServicosImportadosPendentes(dados, contaOfflineAtiva()), mesReferencia, pendencias);
};

export const useLeituras = (onFeedback = () => {}) => {
  const dataAtual = useDataLeituras();
  const mesReferencia = getCurrentMonthKey(dataAtual);
  const diaAtual = dataAtual.getDate();
  const ultimoDiaDoMes = new Date(dataAtual.getFullYear(), dataAtual.getMonth() + 1, 0).getDate();
  const [dadosLeituras, setLeituras] = useState([]);
  const [cacheCarregado, setCacheCarregado] = useState(false);
  const ocultadosNestaSessao = useRef(new Set());
  const marcacoesEmAndamento = useRef(0);
  const ultimaAtualizacaoStatus = useRef(0);
  const leituras = useMemo(
    () => leiturasParaMes(dadosLeituras, mesReferencia),
    [dadosLeituras, mesReferencia]
  );
  const [reloadKey, setReloadKey] = useState(0);
  const [mesPreparado, setMesPreparado] = useState(null);
  const [preparandoCiclos, setPreparandoCiclos] = useState(true);

  useEffect(() => {
    const atualizarServicos = ({ detail }) => {
      if (detail?.userId !== contaOfflineAtiva()) return;
      setLeituras(atuais => aplicarServicosImportadosPendentes(atuais, detail.userId));
    };
    if (typeof window === 'undefined') return;
    window.addEventListener('servicos_importados_ucondo', atualizarServicos);
    return () => window.removeEventListener('servicos_importados_ucondo', atualizarServicos);
  }, []);

  useEffect(() => {
    let isMounted = true;
    const conta = contaOfflineAtiva();
    const filtrarVisiveis = itens => itens.filter(item =>
      !item.compartilhado || !ocultadosNestaSessao.current.has(`${conta}:${item.id}`)
    );
    setPreparandoCiclos(true);
    const prepararCiclos = async dados => {
      const preparados = [];
      for (const condominio of dados) {
        if (!isMounted) return [];
        try {
          await cicloMensalService.processar({ condominio, mesAtual: mesReferencia });
          preparados.push({ ...condominio, cicloPendente: null });
        } catch (error) {
          preparados.push({ ...condominio, cicloPendente: error.message });
          onFeedback(`${condominio.nome}: ${error.message}`, 'warning');
        }
      }
      return preparados;
    };

    const carregar = async () => {
      let preparados = [];
      // Finaliza primeiro os ciclos locais, inclusive sem rede, antes de abrir cards.
      try {
        const cachedData = armazenamentoOffline.getItem('condominios_cache');
        if (cachedData && isMounted) {
          preparados = await prepararCiclos(protegerValoresNoCache(JSON.parse(cachedData), contaOfflineAtiva()));
          if (isMounted) setLeituras(aplicarMesAtual(filtrarVisiveis(preparados), mesReferencia));
        }
      } catch (e) {
        console.warn("Erro ao ler cache local de condominios", e);
      }
      if (!isMounted) return;
      setCacheCarregado(true);
      setMesPreparado(mesReferencia);
      setPreparandoCiclos(false);

      // 2. BUSCA EM BACKGROUND NO SUPABASE (Silenciosa)
      buscarCondominios(mesReferencia)
        .then(async (dados) => {
          if (isMounted) {
            // Não repetir uma limpeza em background enquanto o usuário edita.
            const conhecidos = new Map(preparados.map(item => [String(item.id), item]));
            const novos = await prepararCiclos(dados.filter(item => !conhecidos.has(String(item.id))));
            if (!isMounted) return;
            const ciclos = new Map(novos.map(item => [String(item.id), item]));
            const atuais = aplicarMesAtual(filtrarVisiveis(dados).map(item => ({ ...item,
              cicloPendente: (conhecidos.get(String(item.id)) || ciclos.get(String(item.id)))?.cicloPendente || null,
            })), mesReferencia);
            setLeituras(atuais);
            armazenamentoOffline.setItem('condominios_cache', JSON.stringify(atuais));
          }
        })
        .catch((error) => {
          // Se houver erro de rede, mas já temos cache, silencie o erro para não travar a UI
          if (isMounted) {
            const hasCache = !!armazenamentoOffline.getItem('condominios_cache');
            if (!hasCache) {
               onFeedback(error.message, 'error');
            }
          }
        });
    };
    carregar();

    return () => {
      isMounted = false;
    };
  }, [onFeedback, reloadKey, mesReferencia]);

  useEffect(() => {
    if (!cacheCarregado) return;
    try {
      const cache = JSON.parse(armazenamentoOffline.getItem('condominios_cache') || '[]');
      const porId = new Map(cache.map((item) => [String(item.id), item]));
      // Persiste apenas a marcação mensal, preservando edições locais de outros campos.
      const atualizados = leituras.map((item) => ({
        ...(porId.get(String(item.id)) || item),
        compartilhado: item.compartilhado,
        valor: item.valor,
        completo: item.completo,
        concluidoPorNome: item.concluidoPorNome || null,
        conclusaoPendente: Boolean(item.conclusaoPendente),
        mesReferencia: item.mesReferencia,
      }));
      armazenamentoOffline.setItem('condominios_cache', JSON.stringify(atualizados));
    } catch (error) {
      console.warn('Erro ao salvar cache local de condomínios', error);
    }
  }, [leituras, cacheCarregado]);

  const adicionarLeitura = async (novaLeitura) => {
    try {
      const leitura = await salvarCondominio(novaLeitura);
      try { await cicloMensalService.processar({ condominio: leitura, mesAtual: getCurrentMonthKey() }); }
      catch (error) { onFeedback(error.message, 'warning'); }
      setLeituras((previous) => [leitura, ...previous]);
      return leitura;
    } catch (error) {
      onFeedback(error.message, 'error');
      return null;
    }
  };

  const toggleCompleto = async (id) => {
    // Fixa o mês do toque, mesmo que a resposta chegue depois da meia-noite.
    const mesDoToque = getCurrentMonthKey();
    const leituraAnterior = aplicarMesAtual(dadosLeituras, mesDoToque).find((item) => item.id === id);
    if (!leituraAnterior) {
      return;
    }

    const novaMarcacao = !leituraAnterior.completo && !leituraAnterior.conclusaoPendente;
    const conta = contaOfflineAtiva();

    setLeituras((previous) =>
      previous.map((item) =>
        item.id === id && getCurrentMonthKey() === mesDoToque
          ? { ...item, completo: false, conclusaoPendente: novaMarcacao, concluidoPorNome: null, mesReferencia: mesDoToque } : item
      )
    );

    marcacoesEmAndamento.current += 1;
    try {
      const status = await alternarStatusLeitura(id, mesDoToque, !novaMarcacao);
      if (conta !== contaOfflineAtiva()) return;
      setLeituras(previous => previous.map(item => item.id === id && item.mesReferencia === mesDoToque
        ? { ...item, completo: status?.concluido === true,
          conclusaoPendente: status?.solicitada === true && status.concluido !== true } : item));
      if (status?.concluido) await NotificationService.cancelForLeitura(id);
      else if (novaMarcacao) onFeedback('Marcação registrada. Aguardando confirmação do uCondo.', 'info');
    } catch (error) {
      if (conta !== contaOfflineAtiva()) return;
      const mensagemErro = error?.message || '';
      const falhaDeRede = mensagemErro.includes('Failed to fetch') || !navigator.onLine;

      if (falhaDeRede) {

        try {
          const owner = exigirContaOffline();
          const pendencias = lerFilaPersistida('pendencias_offline');
          pendencias.push({
            id,
            completo: novaMarcacao,
            intencao_ucondo: true,
            mes_referencia: mesDoToque,
            _offline_user_id: owner,
            data: new Date().toISOString(),
          });
          gravarFilaPersistida('pendencias_offline', pendencias);
        } catch (storageError) {
          setLeituras(previous => previous.map(item => item.id === id ? leituraAnterior : item));
          onFeedback('Não foi possível guardar a alteração offline. O status anterior foi preservado.', 'error');
        }

        return;
      }

      setLeituras((previous) =>
        previous.map((item) => (item.id === id && getCurrentMonthKey() === mesDoToque ? leituraAnterior : item))
      );
      onFeedback(error.message, 'error');
    } finally {
      marcacoesEmAndamento.current -= 1;
      ultimaAtualizacaoStatus.current = Date.now();
    }
  };

  const deletarLeitura = async (id) => {
    const leituraAnterior = leituras.find((item) => item.id === id);
    if (leituraAnterior?.compartilhado) {
      const conta = contaOfflineAtiva();
      try {
        await deletarCondominio(id, { compartilhado: true });
        ocultadosNestaSessao.current.add(`${conta}:${id}`);
        if (conta === contaOfflineAtiva()) {
          setLeituras((previous) => previous.filter((item) => item.id !== id));
          await NotificationService.cancelForLeitura(id);
        }
      } catch (error) {
        onFeedback(error.message, 'error');
      }
      return;
    }
    await NotificationService.cancelForLeitura(id);
    setLeituras((previous) => previous.filter((item) => item.id !== id));

    try {
      await deletarCondominio(id);
    } catch (error) {
      if (leituraAnterior) {
        setLeituras((previous) => [leituraAnterior, ...previous]);
      }
      onFeedback(error.message, 'error');
    }
  };

  const editarLeitura = async (idTarget, novosDados) => {
    const compartilhado = leituras.find(item => item.id === idTarget)?.compartilhado === true;
    if (!compartilhado) await NotificationService.cancelForLeitura(idTarget);
    try {
      // 1. Sincronização direta com o Supabase (garantia de salvamento)
      const leituraAtualizada = await atualizarCondominio(idTarget, novosDados, { compartilhado });
      const alteracoes = compartilhado ? leituraAtualizada : { ...leituraAtualizada, ...novosDados };

      // 2. Atualização da Interface Pós-Sucesso (Forçando a entrada dos novosDados incluindo os nulls)
      setLeituras((previous) =>
        previous.map((item) => (String(item.id) === String(idTarget) ? { ...item, ...alteracoes } : item))
      );

      // 3. Atualização no Cache Local para refletir a nova verdade
      try {
        const cache = JSON.parse(armazenamentoOffline.getItem('condominios_cache') || '[]');
        const novoCache = cache.map(c => String(c.id) === String(idTarget) ? { ...c, ...alteracoes } : c);
        armazenamentoOffline.setItem('condominios_cache', JSON.stringify(novoCache));
      } catch (e) {
        console.warn('Erro ao atualizar cache local após edição', e);
      }

      return true;
    } catch (error) {
      console.error('Erro ao editar condomínio:', error);
      onFeedback('Não foi possível salvar as alterações. Verifique sua conexão e tente novamente.', 'error');
      return false;
    }
  };

  const leiturasHoje = useMemo(
    () => leituras.filter((item) => {
      if (item.completo) return false;
      const dia = extrairNumeroDia(item.diaLeitura);
      return dia === diaAtual;
    }),
    [leituras, diaAtual]
  );

  const leiturasAmanha = useMemo(
    () => leituras.filter((item) => {
      if (item.completo) return false;
      const dia = extrairNumeroDia(item.diaLeitura);
      return dia !== null && diaAtual < ultimoDiaDoMes && dia === diaAtual + 1;
    }),
    [leituras, diaAtual, ultimoDiaDoMes]
  );

  const leiturasAtrasadas = useMemo(
    () => leituras.filter((item) => {
      if (item.completo) return false;
      const dia = extrairNumeroDia(item.diaLeitura);
      return dia !== null && dia < diaAtual;
    }),
    [leituras, diaAtual]
  );

  const totalValor = useMemo(
    () => leituras.reduce((sum, item) => sum + Number(item.valor), 0),
    [leituras]
  );

  const totalConcluidos = useMemo(
    () => leituras.filter((item) => item.completo).length,
    [leituras]
  );

  const totalFaturado = useMemo(() => calcularTotalFaturado(leituras), [leituras]);

  const percentualConcluido = useMemo(() => {
    if (leituras.length === 0) {
      return 0;
    }
    return Math.round((totalConcluidos / leituras.length) * 100);
  }, [leituras.length, totalConcluidos]);

  const mesAnoFormatado = useMemo(() => {
    const [year, month] = mesReferencia.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString('pt-BR', {
      month: 'long',
      year: 'numeric',
    });
  }, [mesReferencia]);

  // Mantém o verde e o "Concluído por ..." atualizados quando outra pessoa da equipe marca um card:
  // ao voltar para o app e a cada 2 minutos com a tela aberta. Só mexe no status dos cards que já
  // estão na tela (sem a tela de "Preparando"), e espera terminar qualquer marcação feita aqui.
  useEffect(() => {
    if (!cacheCarregado || typeof document === 'undefined' || typeof window === 'undefined') return undefined;
    let ativo = true;
    const atualizar = async () => {
      if (!ativo || document.visibilityState !== 'visible' || !navigator.onLine) return;
      if (marcacoesEmAndamento.current > 0) return;
      if (Date.now() - ultimaAtualizacaoStatus.current < INTERVALO_MINIMO_STATUS_MS) return;
      ultimaAtualizacaoStatus.current = Date.now();
      const conta = contaOfflineAtiva();
      try {
        const remotos = await buscarCondominios(mesReferencia);
        if (!ativo || marcacoesEmAndamento.current > 0 || conta !== contaOfflineAtiva()) return;
        setLeituras(previous => mesclarStatusRemoto(previous, remotos, mesReferencia, pendenciasDaConta()));
      } catch {
        // Sem rede ou servidor indisponível: tenta de novo na próxima vez.
      }
    };
    const aoMostrar = () => { if (document.visibilityState === 'visible') void atualizar(); };
    document.addEventListener('visibilitychange', aoMostrar);
    window.addEventListener('online', aoMostrar);
    const listener = Capacitor.isNativePlatform()
      ? CapacitorApp.addListener('appStateChange', ({ isActive }) => { if (isActive) void atualizar(); }).catch(() => null)
      : null;
    const timer = window.setInterval(() => { void atualizar(); }, INTERVALO_PERIODICO_STATUS_MS);
    return () => {
      ativo = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', aoMostrar);
      window.removeEventListener('online', aoMostrar);
      void listener?.then(handle => handle?.remove?.());
    };
  }, [cacheCarregado, mesReferencia]);

  const recarregarCondominios = () => {
    setReloadKey((previous) => previous + 1);
  };

  return {
    leituras,
    mesAnoFormatado,
    totalValor,
    totalFaturado,
    totalConcluidos,
    percentualConcluido,
    leiturasHoje,
    leiturasAmanha,
    leiturasAtrasadas,
    adicionarLeitura,
    toggleCompleto,
    deletarLeitura,
    editarLeitura,
    recarregarCondominios,
    preparandoCiclos: preparandoCiclos || mesPreparado !== mesReferencia,
  };
};
