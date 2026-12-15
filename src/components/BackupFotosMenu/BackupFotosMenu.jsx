import { armazenamentoOffline } from '../../services/armazenamentoOffline.js';
import { customAlert } from '../../components/CustomPrompt/CustomPrompt';
import ModalConfirmacaoDestrutiva from '../ModalConfirmacaoDestrutiva/ModalConfirmacaoDestrutiva';
import React, { useState, useEffect } from 'react';
import { Filesystem, Directory } from '../../services/arquivosOffline.js';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { X, Folder, Image as ImageIcon, Share2, ChevronDown, ChevronRight, Loader2, RefreshCw, Trash2, Search, Cloud, Clock, CloudUpload, HardDrive, Droplet, Flame, Zap, Images, BadgeCheck, Smartphone, CheckCircle2 } from 'lucide-react';
import { buscarCondominios } from '../../services/condominioService';
import { supabase } from '../../services/supabase';
import { filesystemService } from '../../services/filesystemService';
import { readFilaSync, sincronizarFilaEmBackground } from '../../services/syncService';
import { recontarPendentes, agruparChamadas, manterSeloEnviado } from '../../utils/pendentesLote.js';
import { resumirFilaRestante, mensagemResultadoSync } from '../../utils/resumoFilaEnvio.js';
import { donoDoItem } from '../../services/offlineQueueStorage.js';
import { exportarFotosCondominioZip } from '../../services/fotoExportService';
import { limpezaFotosService } from '../../services/limpezaFotosService.js';
import { formatarBytes, mensagemNadaParaLiberar } from '../../services/limpezaFotosCore.js';
import { reenvioNuvemService, statusFotosRemovidas, enviosUcondoConfirmados } from '../../services/reenvioNuvemService.js';
import { caminhoDoFotoUrl, nomeLocalLimpo } from '../../services/reenvioNuvemCore.js';
import {
  interpretarPastaLote, resolverNomeCondominio, normalizarMtime, agruparFotosPorMes,
  ordenarLotes, filtrarLotes, rotuloMesCurto, formatarDataFoto, formatarDataHora, unidadeDoArquivo, gruposDoLote, contarServicos, plural, agruparFotosOnline, mesBrasilia, marcarConfirmadasUcondo
} from '../../utils/lotesOfflineUtils.js';
import './BackupFotosMenu.css';

const extractStoragePath = (urlOrPath) => {
  if (!urlOrPath || typeof urlOrPath !== 'string') return null;
  const withoutQuery = urlOrPath.split('?')[0];
  const match = withoutQuery.match(/\/public\/fotos_leituras\/(.+)$/);
  let path = match ? match[1] : withoutQuery;
  
  if (!match) {
    const match2 = path.match(/fotos_leituras\/(.+)$/);
    if (match2) path = match2[1];
  }
  
  try {
    return decodeURIComponent(path);
  } catch (e) {
    return path;
  }
};

const removerFotosStorageConfirmado = async (paths) => {
  const pathsUnicos = [...new Set(paths.filter(Boolean))];
  if (pathsUnicos.length === 0) return;

  const { data, error } = await supabase.storage
    .from('fotos_leituras')
    .remove(pathsUnicos);

  if (error) throw error;

  const removidos = new Set((data || []).map(item => item.name));
  const naoRemovidos = pathsUnicos.filter(path => !removidos.has(path));
  if (naoRemovidos.length > 0) {
    throw new Error('O armazenamento não confirmou a exclusão de todas as fotos.');
  }
};

const itemFilaPertenceAoArquivo = (itemFila, arquivo) => {
  const caminho = String(arquivo.path || '').replace(/\\/g, '/');
  const caminhoFila = String(itemFila.photoPath || '').replace(/\\/g, '/');
  if (caminho && caminhoFila) return caminhoFila === caminho;

  const pastaArquivo = filesystemService.sanitizeName(arquivo.condominio_nome);
  const pastaFila = filesystemService.sanitizeName(itemFila.condominio_nome || itemFila.condominioNome);
  const mesmoCondominio = !!(pastaArquivo && pastaFila && pastaArquivo === pastaFila);
  const mesmoArquivo = String(itemFila.fileName || '').split('/').pop() === arquivo.name;
  return mesmoCondominio && mesmoArquivo;
};

const BackupFotosMenu = ({ isOpen, onClose, abrirOnline = false, userId, condominiosProprios = [] }) => {
  const podeExcluirFotoOnline = item => item.isPending || (item.condominio_id
    ? condominiosProprios.includes(item.condominio_id) && extractStoragePath(item.foto_url)?.startsWith('equipe/')
    : item.leiturista_id === userId);
  const [activeTab, setActiveTab] = useState('offline'); // 'offline' | 'online'

  useEffect(() => {
    if (isOpen && abrirOnline) setActiveTab('online');
  }, [isOpen, abrirOnline]);

  // ================= Offline State =================
  const [condominios, setCondominios] = useState([]);
  const [isLoadingOffline, setIsLoadingOffline] = useState(false);
  const [expandedCondo, setExpandedCondo] = useState(null);
  const [isSharing, setIsSharing] = useState(false);
  const [fotoAmpliada, setFotoAmpliada] = useState(null);
  const [buscaOffline, setBuscaOffline] = useState('');
  const [analisandoEspaco, setAnalisandoEspaco] = useState(false);
  const [progressoEspaco, setProgressoEspaco] = useState(null);
  const [reenviandoLote, setReenviandoLote] = useState(null); // { path, feitas, total }
  const [analiseEspaco, setAnaliseEspaco] = useState(null);

  // ================= Online State =================
  const [searchQuery, setSearchQuery] = useState('');
  const [onlinePhotos, setOnlinePhotos] = useState([]);
  const [isSearchingOnline, setIsSearchingOnline] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [fotosSelecionadas, setFotosSelecionadas] = useState([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const [expandedCondoOnline, setExpandedCondoOnline] = useState(null);
  const [backupParaExcluir, setBackupParaExcluir] = useState(null);
  
  const longPressTimerRef = React.useRef(null);
  const [fotoParaExcluir, setFotoParaExcluir] = useState(null);
  const [loteParaExcluir, setLoteParaExcluir] = useState(null);

  const startLongPress = (type, item) => {
    if (type === 'online' && !podeExcluirFotoOnline(item)) return;
    longPressTimerRef.current = setTimeout(() => {
      setFotoParaExcluir({ type, item });
    }, 1000);
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleExcluirFotoConfirm = async () => {
    if (!fotoParaExcluir) return;
    const { type, item } = fotoParaExcluir;
    
    // Fecha o modal IMEDIATAMENTE para não ficar travado
    setFotoParaExcluir(null);

    try {
      if (type === 'offline') {
        const filePath = item.path || `Backups/${item.condominio_nome}/${item.name}`;
        await Filesystem.deleteFile({
          path: filePath,
          directory: Directory.Data
        });
        
        try {
          const chaveFila = 'fila_sync_auto';
          let fila = JSON.parse(armazenamentoOffline.getItem(chaveFila) || '[]');
          let novaFila = fila.filter(f => !itemFilaPertenceAoArquivo(f, item));
          armazenamentoOffline.setItem(chaveFila, JSON.stringify(novaFila));
        } catch(e) {}
        
        await carregarPastas();
      } else if (type === 'online') {
        if (item.foto_url && typeof item.foto_url === 'string') {
          const path = extractStoragePath(item.foto_url);
          if (path) {
            await removerFotosStorageConfirmado([path]);
          }
        }
        
        if (item.id && !item.isPending) {
          const { data: registrosExcluidos, error: deleteError } = await supabase
            .from('leituras_detalhes')
            .delete()
            .eq('id', item.id)
            .select('id');

          if (deleteError) throw deleteError;
          if (registrosExcluidos?.length !== 1) {
            throw new Error('O banco de dados não confirmou a exclusão da foto.');
          }
        }

        try {
          const chaveFila = 'fila_sync_auto';
          let fila = JSON.parse(armazenamentoOffline.getItem(chaveFila) || '[]');
          let novaFila = fila.filter(f => f.id !== item.id);
          armazenamentoOffline.setItem(chaveFila, JSON.stringify(novaFila));
        } catch(e) {}
        
        setOnlinePhotos(prev => prev.filter(p => p.id !== item.id));
      }
      
      window.dispatchEvent(new CustomEvent('leiturasAtualizadas'));
      await customAlert('Foto excluída com sucesso!');
    } catch (err) {
      console.error('Erro ao excluir foto:', err);
      await customAlert('Erro ao excluir foto: ' + err.message);
    }
  };

  const handleExcluirBackupConfirm = async () => {
    const backupAtual = backupParaExcluir;
    setBackupParaExcluir(null);
    
    try {
      const { data: sessionData } = await supabase.auth.getUser();
      const userId = sessionData?.user?.id;
      if (userId && backupAtual?.nome) {
        
        // 1. Apagar as fotos do Storage
        const pathsParaDeletar = backupAtual.arquivos
          .map(arq => extractStoragePath(arq.foto_url))
          .filter(Boolean);

        if (pathsParaDeletar.length > 0) {
          await removerFotosStorageConfirmado(pathsParaDeletar);
        }

        // 2. Apagar o registro da tabela
        const idsParaDeletar = backupAtual.arquivos
          .filter(item => !item.isPending && item.id)
          .map(item => item.id);
        let registrosExcluidos = [];

        if (idsParaDeletar.length > 0) {
          const { data, error } = await supabase
            .from('leituras_detalhes')
            .delete()
            .in('id', idsParaDeletar)
            .select('id');

          if (error) throw error;
          registrosExcluidos = data || [];
        }

        const registrosEsperados = idsParaDeletar.length;
        if (registrosExcluidos?.length !== registrosEsperados) {
          throw new Error('O banco de dados não confirmou a exclusão de todas as fotos.');
        }

        // 3. Limpar a fila local somente depois da confirmação da nuvem
        try {
          const chaveFila = 'fila_sync_auto';
          let fila = JSON.parse(armazenamentoOffline.getItem(chaveFila) || '[]');
          const pendenciasExcluidas = new Set(backupAtual.arquivos.filter(item => item.isPending).map(item => item.id));
          let novaFila = fila.filter(f => !pendenciasExcluidas.has(f.id));
          armazenamentoOffline.setItem(chaveFila, JSON.stringify(novaFila));
        } catch (err) {
          console.error('Erro ao purgar item local da fila:', err);
        }
        
        // 4. Atualizar a UI e fechar modal
        const fotosExcluidas = new Set(backupAtual.arquivos.map(item => item.id));
        setOnlinePhotos(prev => prev.filter(item => !fotosExcluidas.has(item.id)));
        window.dispatchEvent(new CustomEvent('leiturasAtualizadas'));
        await customAlert('Backup e fotos excluídos permanentemente!');
      }
    } catch (err) {
      console.error('Erro ao excluir backup online:', err);
      await customAlert('Erro ao excluir backup da nuvem: ' + err.message);
    }
  };

  const toggleCondoOnline = (pathFisico) => {
    setExpandedCondoOnline(prev => prev === pathFisico ? null : pathFisico);
  };

  useEffect(() => {
    const handleSyncStatus = (e) => {
      setIsSyncing(e.detail?.syncing || false);
    };
    const handleAtualizadas = () => {
      // Re-fetch online tab when sync finishes an item
      window.dispatchEvent(new CustomEvent('refreshOnlineTab'));
    };
    window.addEventListener('syncStatus', handleSyncStatus);
    window.addEventListener('leiturasAtualizadas', handleAtualizadas);
    return () => {
      window.removeEventListener('syncStatus', handleSyncStatus);
      window.removeEventListener('leiturasAtualizadas', handleAtualizadas);
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'online') {
      const delayDebounceFn = setTimeout(() => {
        handleSearchOnline();
      }, 500);

      const doRefresh = () => handleSearchOnline();
      window.addEventListener('refreshOnlineTab', doRefresh);

      return () => {
        clearTimeout(delayDebounceFn);
        window.removeEventListener('refreshOnlineTab', doRefresh);
      };
    }
  }, [searchQuery, activeTab]);

  // Abrir os backups já dispara o envio do que estiver pendente (sem aviso;
  // a trava do serviço ignora se um envio já estiver em andamento).
  useEffect(() => {
    if (isOpen) sincronizarFilaEmBackground().catch(() => {});
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && activeTab === 'offline') {
      carregarPastas();
    }

    const handleLeiturasUpdated = () => {
      if (isOpen && activeTab === 'offline') {
        carregarPastas();
      }
    };

    window.addEventListener('leiturasAtualizadas', handleLeiturasUpdated);
    return () => window.removeEventListener('leiturasAtualizadas', handleLeiturasUpdated);
  }, [isOpen, activeTab]);

  // Pendentes ao vivo: a fila avisa a cada foto que sai dela (offline_queue_updated).
  // Só reconta com a fila do aparelho; não relê as fotos do disco nem usa a rede.
  useEffect(() => {
    if (!isOpen || activeTab !== 'offline') return undefined;
    const recontar = agruparChamadas(() => {
      let fila;
      try { fila = readFilaSync(); } catch { return; } // fila ilegível: mantém o que está na tela
      setCondominios(prev => recontarPendentes(prev, fila, itemFilaPertenceAoArquivo));
    }, 300);
    const aoVoltarParaOApp = () => { if (document.visibilityState === 'visible') recontar(); };
    const aoTerminarEnvio = (e) => { if (e.detail?.syncing === false) recontar(); };
    window.addEventListener('offline_queue_updated', recontar);
    window.addEventListener('syncStatus', aoTerminarEnvio);
    document.addEventListener('visibilitychange', aoVoltarParaOApp);
    return () => {
      recontar.cancelar();
      window.removeEventListener('offline_queue_updated', recontar);
      window.removeEventListener('syncStatus', aoTerminarEnvio);
      document.removeEventListener('visibilitychange', aoVoltarParaOApp);
    };
  }, [isOpen, activeTab]);

  // ================= Offline Functions =================
  const handleSincronizacaoManual = async () => {
    setSincronizando(true);
    try {
      await sincronizarFilaEmBackground();

      const filaRestante = readFilaSync();

      // Os lotes são relidos nas duas abas: o aviso conta as fotos do mesmo
      // jeito que os cards, e separa o que não aparece em card nenhum.
      const lotes = await carregarPastas();
      if (activeTab !== 'offline') await handleSearchOnline();

      const resumo = resumirFilaRestante(filaRestante, lotes, itemFilaPertenceAoArquivo, donoDoItem, userId);
      await customAlert(mensagemResultadoSync(resumo));
    } catch (err) {
      await customAlert('Erro na sincronização: ' + err.message);
    } finally {
      setSincronizando(false);
    }
  };

  const carregarPastas = async () => {
    setIsLoadingOffline(true);
    try {
      let files = [];
      try {
        files = await filesystemService.listarLotes();
      } catch (err) {
        console.warn('[BackupFotosMenu] Raiz não encontrada ou vazia. Retornando silenciosamente.', err);
        setCondominios([]);
        setIsLoadingOffline(false);
        return [];
      }
      
      let dbCondominios = [];
      try {
        dbCondominios = await buscarCondominios();
      } catch (e) {}

      const filaSync = readFilaSync();

      const pastasEncontradas = await Promise.all(
        files.map(async (pasta) => {
          const nomePasta = pasta.name || pasta;
          try {
            const rawArquivos = await filesystemService.listarFotosLote(nomePasta);
            
            const filesData = await Promise.all(
              rawArquivos.map(async (arquivo) => {
                const fName = arquivo.name || arquivo;
                if (fName.endsWith('.jpg') || fName.endsWith('.jpeg') || fName.endsWith('.png')) {
                   const sourcePath = `Backups/${nomePasta}/${fName}`;
                   // Lê o URI e usa Capacitor para gerar caminho WebView
                   const uriResult = await Filesystem.getUri({
                     path: sourcePath,
                     directory: Directory.Data
                   });
                   const webPath = Capacitor.convertFileSrc(uriResult.uri);

                   // readdir do Capacitor já traz mtime; stat é o fallback.
                   let mtime = normalizarMtime(arquivo?.mtime ?? arquivo?.ctime);
                   if (!mtime) {
                     try {
                       const info = await Filesystem.stat({ path: sourcePath, directory: Directory.Data });
                       mtime = normalizarMtime(info?.mtime ?? info?.ctime);
                     } catch (e) {}
                   }

                   const bytes = Number(arquivo?.size) || 0;
                   const arquivoAtual = { path: sourcePath, name: fName, condominio_nome: nomePasta };
                   const isPending = filaSync.some(item => itemFilaPertenceAoArquivo(item, arquivoAtual));

                   return {
                      name: fName,
                      dataUrl: webPath,
                      isPending: isPending,
                      path: sourcePath,
                      condominio_nome: nomePasta,
                      mtime,
                      bytes
                   };
                }
                return null;
              })
            );

            const validFiles = filesData.filter(Boolean);
            if (validFiles.length > 0) {
              // Pastas da virada mensal: <Nome>_<AAAA>_<MM>_<uuid>. Antes o uuid aparecia como nome.
              const { base, arquivo, mesArquivado } = interpretarPastaLote(nomePasta);
              const nomeOriginal = resolverNomeCondominio(base, dbCondominios);
              const arquivosOrdenados = [...validFiles].sort((a, b) => (b.mtime || 0) - (a.mtime || 0));

              return {
                nome: nomeOriginal,
                pathFisico: nomePasta,
                base,
                arquivo,
                mesArquivado,
                ultimaFoto: arquivosOrdenados[0]?.mtime || null,
                pendentes: validFiles.filter(f => f.isPending).length,
                bytes: validFiles.reduce((s, f) => s + (f.bytes || 0), 0),
                arquivos: arquivosOrdenados
              };
            }
          } catch (e) {
            console.error(`[BackupFotosMenu] Erro ao processar a pasta ${nomePasta}:`, e);
          }
          return null;
        })
      );

      const resultadosFinais = ordenarLotes(pastasEncontradas.filter(Boolean));
      setCondominios(prev => manterSeloEnviado(prev, resultadosFinais));
      return resultadosFinais;

    } catch (e) {
      console.error('[BackupFotosMenu] Erro geral na leitura das pastas:', e);
      setCondominios([]);
      return [];
    } finally {
      setIsLoadingOffline(false);
    }
  };

  const toggleCondo = (pathFisico) => {
    if (expandedCondo === pathFisico) {
      setExpandedCondo(null);
    } else {
      setExpandedCondo(pathFisico);
    }
  };

  const handleCompartilhar = async (condo) => {
    if (isSharing) return;
    setIsSharing(true);
    try {
      await exportarFotosCondominioZip(condo);
    } catch (error) {
      // AbortError = usuario cancelou o Share nativo — nao e erro para o usuario
      if (error?.name === 'AbortError' || error?.message?.toLowerCase().includes('cancel')) return;
      await customAlert(
        `Erro ao gerar o ZIP: ${error?.message || 'Erro desconhecido'}`,
        'Exportacao ZIP'
      );
    } finally {
      setIsSharing(false);
    }
  };

  const handleLiberarEspaco = async () => {
    if (analisandoEspaco) return;
    setAnalisandoEspaco(true);
    try {
      setProgressoEspaco({ etapa: 'Verificando', feitas: 0, total: 0 });
      const analise = await limpezaFotosService.analisar({
        onProgresso: ({ feitas, total }) => setProgressoEspaco({ etapa: 'Verificando', feitas, total }),
      });
      if (analise.candidatos.length === 0) {
        const motivo = mensagemNadaParaLiberar(analise);
        await customAlert(motivo, 'Liberar espaço');
        return;
      }
      setAnaliseEspaco(analise);
    } catch (err) {
      await customAlert('Não foi possível analisar o espaço. Nada foi apagado. ' +(err?.message || ''), 'Liberar espaço');
    } finally {
      setAnalisandoEspaco(false);
      setProgressoEspaco(null);
    }
  };

  const handleConfirmarLiberarEspaco = async () => {
    const analise = analiseEspaco;
    setAnaliseEspaco(null);
    if (!analise) return;
    setAnalisandoEspaco(true);
    try {
      setProgressoEspaco({ etapa: 'Apagando', feitas: 0, total: analise.candidatos.length });
      const r = await limpezaFotosService.liberar(analise.candidatos, {
        onProgresso: ({ feitas, total }) => setProgressoEspaco({ etapa: 'Apagando', feitas, total }),
      });
      await carregarPastas();
      const extra = r.ignoradas > 0 ? ` ${r.ignoradas} foto(s) mudaram durante o processo e foram mantidas.` : '';
      await customAlert(`${r.apagadas} foto(s) removidas do aparelho, ${formatarBytes(r.bytes)} liberados.${extra}`, 'Liberar espaço');
    } catch (err) {
      await customAlert('Erro ao liberar espaço: ' + (err?.message || ''), 'Liberar espaço');
    } finally {
      setAnalisandoEspaco(false);
      setProgressoEspaco(null);
    }
  };

  const mensagemLiberarEspaco = (a) => {
    if (!a) return '';
    const partes = [];
    if (a.porMotivo.ucondo?.fotos) partes.push(`• ${a.porMotivo.ucondo.fotos} foto(s) enviadas ao uCondo há mais de 60 dias (${formatarBytes(a.porMotivo.ucondo.bytes)})`);
    if (a.porMotivo.nuvem.fotos) partes.push(`• ${a.porMotivo.nuvem.fotos} foto(s) de meses antigos já confirmadas na nuvem (${formatarBytes(a.porMotivo.nuvem.bytes)})`);
    if (a.porMotivo.duplicada.fotos) partes.push(`• ${a.porMotivo.duplicada.fotos} foto(s) repetidas da virada do mês (${formatarBytes(a.porMotivo.duplicada.bytes)})`);
    return `Vai liberar ${formatarBytes(a.bytesLiberaveis)}:\n${partes.join('\n')}\n\nFotos pendentes e do mês atual não serão apagadas. As antigas continuam na aba "Busca Online em Nuvem".`;
  };

  const handleReenviarNuvem = async (condo) => {
    if (reenviandoLote) return;
    setReenviandoLote({ path: condo.pathFisico, feitas: 0, total: 0 });
    try {
      const r = await reenvioNuvemService.reenviarLote(condo, {
        onProgresso: ({ feitas, total }) => setReenviandoLote({ path: condo.pathFisico, feitas, total }),
      });
      const partes = [];
      if (r.reenviadas) partes.push(`${r.reenviadas} foto(s) reenviada(s) para a nuvem. O robô já pode usá-las para reenviar ao uCondo.`);
      if (r.jaNaNuvem) partes.push(`${r.jaNaNuvem} já estavam na nuvem.`);
      if (r.semLeitura.length) partes.push(`${r.semLeitura.length} sem leitura correspondente no banco (mantidas só no celular).`);
      if (r.falhas.length) partes.push(`${r.falhas.length} falharam: ${r.falhas.slice(0, 3).join('; ')}`);
      await customAlert(partes.join('\n') || 'Nenhuma foto deste lote precisava ser reenviada.', 'Reenviar para a nuvem');
    } catch (err) {
      await customAlert('Não foi possível reenviar agora (verifique a internet). Nada foi alterado.\n' + (err?.message || ''), 'Reenviar para a nuvem');
    } finally {
      setReenviandoLote(null);
    }
  };

  const handleExcluirLoteClick = (e, condo) => {
    e.stopPropagation();
    setLoteParaExcluir(condo);
  };

  const handleExcluirLoteConfirm = async () => {
    if (!loteParaExcluir) return;
    const condo = loteParaExcluir;
    setLoteParaExcluir(null);

    try {
      await filesystemService.excluirLote(condo.pathFisico);
      setCondominios(prev => prev.filter(c => c.pathFisico !== condo.pathFisico));
      
      if (expandedCondo === condo.pathFisico) {
        setExpandedCondo(null);
      }
    } catch (err) {
      await customAlert('Ocorreu um erro ao excluir o lote: ' + err.message);
    }
  };

  // ================= Online Functions =================
  const handleSearchOnline = async (e) => {
    if (e) e.preventDefault();

    setIsSearchingOnline(true);
    setSearchError('');
    setOnlinePhotos([]);

    try {
      // Com termo de busca: traz o condomínio inteiro (paginando de 1000 em 1000, até 5000).
      // Sem termo: só as 100 mais recentes, como antes.
      const termo = searchQuery.trim();
      const maximo = termo ? 5000 : 100;
      const data = [];
      for (let de = 0; de < maximo; de += 1000) {
        let query = supabase.from('leituras_detalhes').select('*');
        if (termo) query = query.ilike('condominio_nome', `%${termo}%`);
        const ate = Math.min(de + 1000, maximo) - 1;
        const { data: pagina, error } = await query
          .order('data_leitura', { ascending: false })
          .order('id', { ascending: true })
          .range(de, ate);
        if (error) throw error;
        data.push(...(pagina || []));
        if (!pagina || pagina.length < ate - de + 1) break;
      }
      
      // Filter photos that have a foto_url (somente banco online real)
      const dbPhotos = (data || []).filter(item => item.foto_url);

      const pathsParaAssinar = dbPhotos
        .map(item => extractStoragePath(item.foto_url))
        .filter(Boolean);

      if (pathsParaAssinar.length > 0) {
        const uniquePaths = [...new Set(pathsParaAssinar)];
        try {
          const { data: signedUrlsData, error: signedError } = await supabase.storage
            .from('fotos_leituras')
            .createSignedUrls(uniquePaths, 300);
            
          if (!signedError && signedUrlsData) {
            const urlMap = {};
            signedUrlsData.forEach(item => {
              if (item.signedUrl) {
                urlMap[item.path] = item.signedUrl;
              }
            });
            
            dbPhotos.forEach(item => {
              const path = extractStoragePath(item.foto_url);
              if (path && urlMap[path]) {
                item.foto_signed_url = urlMap[path];
              }
            });
          }
        } catch (e) {
          console.error("Erro ao gerar signed URLs", e);
        }
      }
      
      // Fotos sem link: confere se saíram da nuvem depois do envio ao uCondo.
      const semLink = dbPhotos.filter(item => !item.foto_signed_url).map(item => extractStoragePath(item.foto_url)).filter(Boolean);
      if (semLink.length > 0) {
        try {
          const removidas = await statusFotosRemovidas([...new Set(semLink)]);
          dbPhotos.forEach(item => {
            if (!item.foto_signed_url && removidas.has(extractStoragePath(item.foto_url))) item.enviadaUcondo = true;
          });
          if (removidas.size > 0 && condominios.length === 0) await carregarPastas();
        } catch (e) {
          console.warn('Não foi possível conferir as fotos removidas da nuvem:', e);
        }
      }

      // Envio confirmado no uCondo vale para a foto mesmo que ela ainda esteja na nuvem.
      try {
        marcarConfirmadasUcondo(dbPhotos, await enviosUcondoConfirmados());
      } catch (e) {
        console.warn('Não foi possível conferir os envios ao uCondo:', e);
      }

      // Merge with pending items from syncService
      const filaSync = readFilaSync();
      const localPending = filaSync.map(item => ({
         ...item,
         isPending: true,
         foto_url: null,
         id: item.id,
         created_at: item.timestamp
      }));

      const allPhotos = [...localPending, ...dbPhotos];
      const photos = allPhotos.filter(item => {
         if (!searchQuery.trim()) return true;
         return item.condominio_nome && item.condominio_nome.toLowerCase().includes(searchQuery.trim().toLowerCase());
      });

      setOnlinePhotos(photos);
      
      if (photos.length === 0) {
          setSearchError('Nenhuma foto encontrada.');
      }
    } catch (err) {
      if (err.message && (err.message.includes('Failed to fetch') || err.message.toLowerCase().includes('network'))) {
        setSearchError('Modo Offline: Suas fotos estão salvas com segurança no aparelho e serão enviadas quando a internet retornar.');
      } else {
        setSearchError('Erro ao buscar fotos online: ' + err.message);
      }
    } finally {
      setIsSearchingOnline(false);
    }
  };

  const handleShareWhatsAppOnline = async (itemClicked) => {
    if (isSharing) return;
    setIsSharing(true);

    let itemsToShare = [];

    if (fotosSelecionadas.length > 0) {
      itemsToShare = onlinePhotos.filter(p => fotosSelecionadas.includes(p.id));
    } else if (itemClicked) {
      itemsToShare = [itemClicked];
    }

    if (itemsToShare.length === 0) {
      setIsSharing(false);
      return;
    }

    try {
      const arquivosLocais = [];

      for (let i = 0; i < itemsToShare.length; i++) {
        const item = itemsToShare[i];
        const tempFileName = `share_online_${item.id || Date.now()}_${i}.jpg`;
        const foto_url = item.foto_url;

        if (!foto_url) continue;

        // Foto que saiu da nuvem após o envio ao uCondo: compartilha a cópia do celular.
        if (item.enviadaUcondo) {
          const copia = copiaNoCelular(item);
          if (copia) {
            const { uri } = await Filesystem.getUri({ path: copia.path, directory: Directory.Data });
            arquivosLocais.push(uri.startsWith('file://') ? uri : `file://${uri}`);
          }
          continue;
        }

        const isBase64 = !foto_url.startsWith('http') && foto_url.length > 100;
        
        let pathOrUri = null;

        if (isBase64) {
          const base64Pure = foto_url.replace(/^data:image\/[a-z]+;base64,/, "");
          const savedFile = await Filesystem.writeFile({
            path: tempFileName,
            data: base64Pure,
            directory: Directory.Cache,
            recursive: true
          });
          pathOrUri = savedFile.uri || savedFile.path;
        } else {
          const urlToDownload = item.foto_signed_url;
          if (!urlToDownload) {
             console.error(`Falha ao compartilhar: arquivo sem signed URL (${item.id})`);
             continue;
          }
          const downloadResult = await Filesystem.downloadFile({
            url: urlToDownload,
            path: tempFileName,
            directory: Directory.Cache
          });
          pathOrUri = downloadResult.path || downloadResult.uri;
        }

        if (pathOrUri) {
          const localUri = pathOrUri.startsWith('file://') ? pathOrUri : `file://${pathOrUri}`;
          arquivosLocais.push(localUri);
        }
      }

      if (arquivosLocais.length > 0) {
        await Share.share({
          files: arquivosLocais
        });
      }
    } catch (erro) {
      console.log("Compartilhamento cancelado na Busca Online:", erro);
    } finally {
      setIsSharing(false);
      setFotosSelecionadas([]);
    }
  };

  // Cópia no celular de uma foto da Busca Online (mesmo condomínio e mesmo arquivo).
  const copiaNoCelular = (item) => {
    const caminho = caminhoDoFotoUrl(item.foto_url);
    const arquivo = caminho ? (caminho.split('/').pop().match(/(Apto.+\.(jpe?g|png))$/i) || [])[1] : null;
    if (!arquivo || !item.condominio_nome) return null;
    const base = filesystemService.sanitizeName(item.condominio_nome);
    const mes = mesBrasilia(item.data_leitura);
    if (!mes) return null;
    const mesmoNome = (a) => nomeLocalLimpo(a.name).replace(/[^a-zA-Z0-9._-]/g, '_') === arquivo;
    // Só do mesmo mês: o arquivo da virada daquele mês ou o lote atual com foto tirada naquele mês.
    // (O lote atual reaproveita o nome do arquivo: a foto de dezembro não é cópia da de novembro.)
    for (const lote of condominios.filter(c => c.base === base)) {
      const achada = lote.arquivo
        ? (lote.mesArquivado === mes ? lote.arquivos.find(mesmoNome) : null)
        : lote.arquivos.find(a => mesmoNome(a) && a.mtime && mesBrasilia(new Date(a.mtime).toISOString()) === mes);
      if (achada) return achada;
    }
    return null;
  };

  const renderImage = (item) => {
    if (item.enviadaUcondo) {
      const copia = copiaNoCelular(item);
      return (
        <div className={`online-foto-enviada ${copia ? 'tem-copia' : ''}`} title="Foto já enviada ao uCondo">
          <BadgeCheck size={18} />
          <span>No uCondo</span>
          {copia && <span className="online-foto-copia"><Smartphone size={10} /> no celular</span>}
        </div>
      );
    }
    const foto_url = item.foto_signed_url;
    if (!foto_url) {
      console.warn(`Imagem indisponível (sem signed URL): ${item.id}`);
      return <div className="online-photo-error">Indisponível</div>;
    }
    try {
      const isBase64 = !foto_url.startsWith('http') && foto_url.length > 100;
      const src = isBase64 && !foto_url.startsWith('data:image') 
        ? `data:image/jpeg;base64,${foto_url}` 
        : foto_url;
      
      return <img src={src} alt="Evidência" className="online-photo-img" loading="lazy" onError={(e) => { e.target.onerror = null; e.target.src = 'placeholder.png' }} />;
    } catch (e) {
      return <div className="online-photo-error">Imagem Inválida</div>;
    }
  };

  if (!isOpen) return null;

  return (
    <div className="backup-modal-overlay" onClick={onClose}>
      <div className="backup-modal-container" onClick={(e) => e.stopPropagation()}>
        <header className="backup-modal-header">
          <div className="backup-header-title">
            <Folder size={22} color="#10b981" />
            <h3>Gerenciador de Backups</h3>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button type="button" className="btn-refresh" onClick={handleSincronizacaoManual} disabled={sincronizando} style={{ background: 'none', border: 'none', padding: '4px', cursor: 'pointer', color: '#64748b' }} title="Sincronizar Arquivos">
              <RefreshCw size={20} className={sincronizando ? "spin" : ""} />
            </button>
            <button type="button" className="btn-close-modal" onClick={onClose} style={{ background: 'none', border: 'none', padding: '4px', cursor: 'pointer', color: '#64748b' }}>
              <X size={24} />
            </button>
          </div>
        </header>

        <div className="backup-modal-tabs">
          <button 
            className={`backup-tab ${activeTab === 'offline' ? 'active' : ''}`}
            onClick={() => setActiveTab('offline')}
          >
            <Folder size={16} /> Lotes Offline
          </button>
          <button 
            className={`backup-tab online-tab ${activeTab === 'online' ? 'active' : ''}`}
            onClick={() => setActiveTab('online')}
          >
            <Cloud size={16} /> Busca Online em Nuvem
          </button>
        </div>

        <div className="backup-modal-body">
          {activeTab === 'offline' ? (
            <>
              <div className="backup-actions-bar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: '#f8fafc', borderRadius: '6px', marginBottom: '16px' }}>
                <p className="backup-subtitle" style={{ margin: 0, color: '#64748b', fontSize: '14px' }}>Lotes de fotos salvos offline no aparelho.</p>
              </div>

              {condominios.length > 0 && (
                <div className="espaco-painel">
                  <div className="espaco-info">
                    <HardDrive size={18} color="#475569" />
                    <span>
                      Fotos no aparelho: <strong>{formatarBytes(condominios.reduce((s, c) => s + (c.bytes || 0), 0))}</strong>
                      {' '}em {condominios.reduce((s, c) => s + c.arquivos.length, 0)} fotos
                    </span>
                  </div>
                  <button type="button" className="btn-liberar-espaco" onClick={handleLiberarEspaco} disabled={analisandoEspaco}>
                    {analisandoEspaco ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />}
                    {analisandoEspaco
                      ? (progressoEspaco?.total
                          ? `${progressoEspaco.etapa} ${progressoEspaco.feitas}/${progressoEspaco.total}`
                          : `${progressoEspaco?.etapa || 'Verificando'}...`)
                      : 'Liberar espaço'}
                  </button>
                </div>
              )}

              {condominios.length > 0 && (
                <div className="backup-search-bar offline-search">
                  <div className="search-input-wrapper">
                    <Search size={18} className="search-icon" />
                    <input
                      type="text"
                      placeholder="Buscar condomínio no aparelho..."
                      value={buscaOffline}
                      onChange={(e) => setBuscaOffline(e.target.value)}
                      className="search-input"
                    />
                  </div>
                </div>
              )}

              {isLoadingOffline && condominios.length === 0 ? (
                <div className="backup-loading">
                  <Loader2 size={30} className="spin" />
                  <p>Carregando pastas locais...</p>
                </div>
              ) : condominios.length === 0 ? (
                <div className="backup-empty">
                  <ImageIcon size={48} color="#cbd5e1" />
                  <p>Nenhuma foto salva no armazenamento organizado ainda.</p>
                </div>
              ) : (
                <div className="backup-list">
                  {filtrarLotes(condominios, buscaOffline).length === 0 && (
                    <div className="backup-empty"><p>Nenhum lote encontrado para "{buscaOffline}".</p></div>
                  )}
                  {filtrarLotes(condominios, buscaOffline).map((condo, idx, lista) => (
                    <React.Fragment key={condo.pathFisico}>
                    {condo.arquivo && !lista[idx - 1]?.arquivo && (
                      <div className="backup-section-title">Arquivos de meses fechados</div>
                    )}
                    <div className={`backup-item ${condo.arquivo ? 'is-archive' : ''} ${expandedCondo === condo.pathFisico ? 'expanded' : ''}`}>
                      <div className="backup-item-header" onClick={() => toggleCondo(condo.pathFisico)}>
                        <div className="backup-item-title">
                          {expandedCondo === condo.pathFisico ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
                          <div className="condo-name-block">
                            <span className="condo-name">{condo.nome}</span>
                            <span className="condo-meta">
                              {condo.arquivo && <span className="badge-mes">{rotuloMesCurto(condo.mesArquivado)}</span>}
                              {condo.arquivo ? 'Arquivado na virada' : `Última foto: ${formatarDataHora(condo.ultimaFoto)}`}
                            </span>
                            {(() => {
                              const servicos = contarServicos(condo.arquivos);
                              return (
                                <span className="lote-stats">
                                  <span className="lote-stat lote-stat-total">
                                    <Images size={13} /> {plural(condo.arquivos.length, 'foto', 'fotos')}
                                  </span>
                                  {condo.bytes > 0 && (
                                    <span className="lote-stat"><HardDrive size={13} /> {formatarBytes(condo.bytes)}</span>
                                  )}
                                  {servicos.agua > 0 && (
                                    <span className="lote-stat lote-stat-agua" title="Fotos de água"><Droplet size={13} /> {servicos.agua}</span>
                                  )}
                                  {servicos.gas > 0 && (
                                    <span className="lote-stat lote-stat-gas" title="Fotos de gás"><Flame size={13} /> {servicos.gas}</span>
                                  )}
                                  {servicos.energia > 0 && (
                                    <span className="lote-stat lote-stat-energia" title="Fotos de energia"><Zap size={13} /> {servicos.energia}</span>
                                  )}
                                  {condo.pendentes > 0 && (
                                    <span className="lote-stat lote-stat-pendente"><Clock size={13} /> {plural(condo.pendentes, 'pendente', 'pendentes')}</span>
                                  )}
                                  {condo.pendentes === 0 && condo.recemEnviado && (
                                    <span className="lote-stat lote-stat-enviado" role="status"><CheckCircle2 size={13} /> Tudo enviado</span>
                                  )}
                                </span>
                              );
                            })()}
                          </div>
                        </div>
                        <div className="backup-item-actions">
                          <button 
                            className="btn-delete-batch" 
                            onClick={(e) => handleExcluirLoteClick(e, condo)}
                            title="Excluir Lote"
                          >
                            <Trash2 size={18} color="#ef4444" />
                          </button>
                        </div>
                      </div>

                      {expandedCondo === condo.pathFisico && (
                        <div className="backup-item-details">
                          <div className="file-list-preview" style={{ 
                            display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', 
                            alignContent: 'flex-start', justifyItems: 'start', padding: '8px 0', 
                            height: '240px', overflowY: 'scroll', WebkitOverflowScrolling: 'touch', paddingRight: '6px',
                            marginBottom: '16px' 
                          }}>
                            {gruposDoLote(condo).map(grupo => (
                              <React.Fragment key={grupo.chave}>
                              <div className="foto-grupo-mes" style={{ gridColumn: '1 / -1' }}>
                                {grupo.rotulo} · {grupo.fotos.length} foto(s)
                              </div>
                              {grupo.fotos.map(arq => (
                              <div key={arq.name} className="file-preview-item" title={`${arq.name} — ${formatarDataHora(arq.mtime)}`} style={{ width: '70px', height: '70px', borderRadius: '6px', overflow: 'hidden', flexShrink: 0, border: '1px solid #e2e8f0', backgroundColor: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
                                <img 
                                  src={arq.dataUrl} 
                                  alt={arq.name} 
                                  loading="lazy"
                                  style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'pointer', WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }} 
                                  onClick={() => setFotoAmpliada(arq.dataUrl)}
                                  onTouchStart={() => startLongPress('offline', arq)}
                                  onTouchEnd={clearLongPress}
                                  onMouseDown={() => startLongPress('offline', arq)}
                                  onMouseUp={clearLongPress}
                                  onMouseLeave={clearLongPress}
                                  onContextMenu={(e) => e.preventDefault()}
                                />
                                <div style={{ position: 'absolute', top: '4px', right: '4px', backgroundColor: 'white', borderRadius: '50%', padding: '2px', display: 'flex', boxShadow: '0 1px 2px rgba(0,0,0,0.2)' }}>
                                  {arq.isPending ? <Clock size={12} color="#f59e0b" title="Pendente (só no celular)" /> : <Cloud size={12} color="#10b981" title="Sincronizado" />}
                                </div>
                                <span style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.6)', color: 'white', fontSize: '10px', lineHeight: 1.15, textAlign: 'center', padding: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {unidadeDoArquivo(arq.name)}{!condo.arquivo && arq.mtime ? ` · ${formatarDataFoto(arq.mtime)}` : ''}
                                </span>
                              </div>
                              ))}
                              </React.Fragment>
                            ))}
                          </div>
                          <button 
                            className="btn-share-batch" 
                            onClick={() => handleCompartilhar(condo)}
                            disabled={isSharing}
                          >
                            {isSharing ? <Loader2 size={18} className="spin" /> : <Share2 size={18} />}
                            Compartilhar Lote Completo (WhatsApp)
                          </button>
                          <button
                            type="button"
                            className="btn-reenviar-nuvem"
                            onClick={() => handleReenviarNuvem(condo)}
                            disabled={!!reenviandoLote}
                          >
                            {reenviandoLote?.path === condo.pathFisico ? <Loader2 size={18} className="spin" /> : <CloudUpload size={18} />}
                            {reenviandoLote?.path === condo.pathFisico
                              ? (reenviandoLote.total ? `Reenviando ${reenviandoLote.feitas}/${reenviandoLote.total}` : 'Conferindo na nuvem...')
                              : 'Reenviar fotos deste lote para a nuvem'}
                          </button>
                        </div>
                      )}
                    </div>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="backup-online-section">
              {isSyncing && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '8px', backgroundColor: '#e0f2fe', color: '#0369a1', borderRadius: '6px', marginBottom: '12px', fontSize: '14px', fontWeight: '500' }}>
                  <Loader2 size={16} className="spin" />
                  <span>Sincronizando fotos pendentes...</span>
                </div>
              )}
              <form className="backup-search-bar" onSubmit={(e) => e.preventDefault()}>
                <div className="search-input-wrapper">
                  <Search size={18} className="search-icon" />
                  <input 
                    type="text" 
                    placeholder="Buscar por condomínio..." 
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="search-input"
                  />
                  {isSearchingOnline && <Loader2 size={18} className="spin" style={{ position: 'absolute', right: '12px', color: '#64748b' }} />}
                </div>
              </form>

              {searchError && (
                <div className="backup-error-message">
                  {searchError}
                </div>
              )}

              {isSearchingOnline ? (
                <div className="backup-loading">
                  <Loader2 size={30} className="spin" />
                  <p>Buscando fotos no Supabase...</p>
                </div>
              ) : (
                <div className="backup-list">
                  {agruparFotosOnline(onlinePhotos).map((condo) => (
                    <div key={condo.pathFisico} className={`backup-item ${expandedCondoOnline === condo.pathFisico ? 'expanded' : ''}`}>
                      <div className="backup-item-header" onClick={() => toggleCondoOnline(condo.pathFisico)}>
                        <div className="backup-item-title">
                          {expandedCondoOnline === condo.pathFisico ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
                          <div className="condo-name-block">
                            <span className="condo-name">{condo.nome}</span>
                            <span className="condo-meta">
                              {condo.mes !== 'sem-data' && <span className="badge-mes">{rotuloMesCurto(condo.mes)}</span>}
                              {condo.ultima ? `Leituras até ${formatarDataFoto(condo.ultima)}` : ''}
                            </span>
                            <span className="lote-stats">
                              <span className="lote-stat lote-stat-total"><Images size={13} /> {plural(condo.arquivos.length, 'foto', 'fotos')}</span>
                              {condo.stats.agua > 0 && <span className="lote-stat lote-stat-agua" title="Fotos de água"><Droplet size={13} /> {condo.stats.agua}</span>}
                              {condo.stats.gas > 0 && <span className="lote-stat lote-stat-gas" title="Fotos de gás"><Flame size={13} /> {condo.stats.gas}</span>}
                              {condo.stats.energia > 0 && <span className="lote-stat lote-stat-energia" title="Fotos de energia"><Zap size={13} /> {condo.stats.energia}</span>}
                              {condo.stats.enviadas > 0 && <span className="lote-stat lote-stat-enviada" title="Envio confirmado no uCondo"><BadgeCheck size={13} /> {condo.stats.enviadas} no uCondo</span>}
                              {condo.stats.pendentes > 0 && <span className="lote-stat lote-stat-pendente"><Clock size={13} /> {plural(condo.stats.pendentes, 'pendente', 'pendentes')}</span>}
                            </span>
                          </div>
                        </div>
                        <div className="backup-item-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          {condo.arquivos.every(podeExcluirFotoOnline) && <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setBackupParaExcluir(condo); 
                            }} 
                            style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px' }}
                            title="Excluir do Banco de Dados"
                          >
                            <Trash2 size={18} />
                          </button>}
                        </div>
                      </div>

                      {expandedCondoOnline === condo.pathFisico && (
                        <div className="backup-item-details">
                          <div className="file-list-preview" style={{ 
                            display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', 
                            alignContent: 'flex-start', justifyItems: 'start', padding: '8px 0', 
                            height: '240px', overflowY: 'scroll', WebkitOverflowScrolling: 'touch', paddingRight: '6px',
                            marginBottom: '16px' 
                          }}>
                            {condo.arquivos.map((item) => (
                              <div key={item.id} className="file-preview-item" style={{ width: '70px', height: '70px', borderRadius: '6px', overflow: 'hidden', flexShrink: 0, border: '1px solid #e2e8f0', backgroundColor: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
                                <div 
                                  className="online-photo-img-container" 
                                  style={{ position: 'relative', width: '100%', height: '100%', cursor: item.isPending ? 'default' : 'pointer', backgroundColor: item.isPending ? '#f8fafc' : 'transparent', WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
                                  onClick={() => {
                                    if (!item.isPending && item.enviadaUcondo) {
                                      const copia = copiaNoCelular(item);
                                      if (copia) setFotoAmpliada(copia.dataUrl);
                                      else customAlert('Esta foto já foi enviada ao uCondo e saiu da nuvem para liberar espaço. Neste celular não há cópia dela; a comprovação está no uCondo. Se foi tirada em outro aparelho, a cópia está no celular de quem tirou.', 'Foto já enviada ao uCondo');
                                    } else if (!item.isPending && item.foto_signed_url) {
                                      setFotoAmpliada(item.foto_signed_url);
                                    } else if (!item.isPending) {
                                      console.warn(`Não é possível ampliar: sem signed URL (${item.id})`);
                                    }
                                  }}
                                  onTouchStart={() => startLongPress('online', item)}
                                  onTouchEnd={clearLongPress}
                                  onMouseDown={() => startLongPress('online', item)}
                                  onMouseUp={clearLongPress}
                                  onMouseLeave={clearLongPress}
                                  onContextMenu={(e) => e.preventDefault()}
                                >
                                  {item.isPending ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', width: '100%', color: '#94a3b8' }}>
                                      <CloudUpload size={20} className="spin-slow" />
                                    </div>
                                  ) : (
                                    renderImage(item)
                                  )}
                                  
                                  {!item.isPending && (
                                    <button
                                      type="button"
                                      title="Compartilhar foto"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleShareWhatsAppOnline(item);
                                      }}
                                      disabled={isSharing || (!item.foto_signed_url && !(item.enviadaUcondo && copiaNoCelular(item)))}
                                      style={{
                                        position: 'absolute',
                                        top: '4px',
                                        left: '4px',
                                        backgroundColor: 'rgba(255, 255, 255, 0.9)',
                                        border: 'none',
                                        borderRadius: '50%',
                                        padding: '4px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                                        cursor: 'pointer',
                                        zIndex: 10,
                                        color: '#0284c7'
                                      }}
                                    >
                                      <Share2 size={14} />
                                    </button>
                                  )}

                                  <div style={{ position: 'absolute', top: '4px', right: '4px', backgroundColor: 'white', borderRadius: '50%', padding: '2px', display: 'flex', boxShadow: '0 1px 2px rgba(0,0,0,0.2)' }}>
                                    {item.isPending ? <Clock size={12} color="#f59e0b" title="Pendente na fila" /> : <Cloud size={12} color="#10b981" title="Nuvem" />}
                                  </div>
                                  <span style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.6)', color: 'white', fontSize: '10px', textAlign: 'center', padding: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {item.unidade_id || '-'}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {fotoAmpliada && (
        <div 
          style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.9)', zIndex: 100000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}
          onClick={() => setFotoAmpliada(null)}
        >
          <div style={{ position: 'relative', maxWidth: '100%', maxHeight: '100%' }} onClick={e => e.stopPropagation()}>
            <button 
              type="button" 
              onClick={() => setFotoAmpliada(null)} 
              style={{ position: 'absolute', top: '-40px', right: '0', background: 'none', border: 'none', color: 'white', cursor: 'pointer' }}
            >
              <X size={32} />
            </button>
            <img src={fotoAmpliada} alt="Ampliada" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: '8px' }} />
          </div>
        </div>
      )}
      
      <ModalConfirmacaoDestrutiva
        isOpen={!!fotoParaExcluir}
        onCancel={(e) => {
          if (e && e.stopPropagation) {
            e.stopPropagation();
            e.preventDefault();
          }
          setFotoParaExcluir(null);
        }}
        onConfirm={(e) => {
          if (e && e.stopPropagation) {
            e.stopPropagation();
            e.preventDefault();
          }
          handleExcluirFotoConfirm();
        }}
        titulo="Excluir foto"
        mensagem="Tem certeza que deseja excluir esta foto permanentemente? Essa ação não pode ser desfeita."
        textoCancelar="Cancelar"
        textoConfirmar="Excluir"
      />

      <ModalConfirmacaoDestrutiva
        isOpen={!!analiseEspaco}
        titulo="Liberar espaço"
        mensagem={mensagemLiberarEspaco(analiseEspaco)}
        textoCancelar="Cancelar"
        textoConfirmar="Liberar"
        onConfirm={handleConfirmarLiberarEspaco}
        onCancel={() => setAnaliseEspaco(null)}
      />

      <ModalConfirmacaoDestrutiva
        isOpen={!!loteParaExcluir}
        titulo="Excluir lote"
        mensagem="Deseja realmente excluir este lote de fotos do dispositivo? Essa ação não pode ser desfeita."
        textoCancelar="Cancelar"
        textoConfirmar="Excluir"
        onConfirm={handleExcluirLoteConfirm}
        onCancel={() => setLoteParaExcluir(null)}
      />

      <ModalConfirmacaoDestrutiva
        isOpen={!!backupParaExcluir}
        titulo="Excluir backup"
        mensagem={`Tem certeza que deseja excluir o backup de ${backupParaExcluir?.nome || ''}? Essa ação não pode ser desfeita.`}
        textoCancelar="Cancelar"
        textoConfirmar="Excluir"
        onConfirm={(e) => {
          if (e && e.stopPropagation) {
            e.stopPropagation();
            e.preventDefault();
          }
          handleExcluirBackupConfirm();
        }}
        onCancel={(e) => {
          if (e && e.stopPropagation) {
            e.stopPropagation();
            e.preventDefault();
          }
          setBackupParaExcluir(null);
        }}
      />
    </div>
  );
};

export default BackupFotosMenu;
