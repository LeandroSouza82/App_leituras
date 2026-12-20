import { armazenamentoOffline } from '../../services/armazenamentoOffline.js';
import { carregarUnidadesSemMedidor, definirUnidadeSemMedidor, lerUnidadesSemMedidor } from '../../services/unidadesSemMedidorService';
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Camera as CameraIcon, X, CheckCircle, Settings, FileSpreadsheet, Upload, Trash2 } from 'lucide-react';
import { Filesystem, Directory, Encoding } from '../../services/arquivosOffline.js';
import { Capacitor } from '@capacitor/core';
import { LeituraService } from '../../services/leituraService';
import { CameraService } from '../../services/cameraService';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import ModalGerenciarUnidades from '../ModalGerenciarUnidades/ModalGerenciarUnidades';
import PreviewFotoModal from '../PreviewFotoModal/PreviewFotoModal';
import { StorageService } from '../../services/storageService';
import { ImageStampService } from '../../services/imageStampService';
import { supabase } from '../../services/supabase';
import { salvarLeituraOffline } from '../../services/syncService';
import { lerFilaPersistida, exigirContaOffline, periodoDoItem, obterIdentificadorLeitura } from '../../services/offlineQueueStorage';
import { sincronizarLeiturasNuvemParaLocal, obterLeituraAnterior, obterMapaLeiturasAnteriores, deduplicarGavetaAnteriores } from '../../services/leiturasAnterioresService';
import { filesystemService } from '../../services/filesystemService';
import { FotoLeituraService } from '../../services/fotoLeituraService';
import { UCondoImportService } from '../../services/ucondoImportService';
import { customConfirm, customConfirmDestrutivo, customAlert } from '../CustomPrompt/CustomPrompt';
import CustomCamera from '../CustomCamera/CustomCamera';
import { parseLeituraNumerica, formatarLeitura4Casas } from '../../utils/leituraNumerica';
import { ordenarUnidadesNatural } from '../../utils/ordenarUnidades';
import { obterServicosAtivos } from '../../utils/servicosCondominio';
import { cicloMensalService, cicloJaFinalizado } from '../../services/cicloMensalService';
import { getCurrentMonthKey } from '../../utils/mesLeituras';
import { registrarEnvioUcondo } from '../../services/ucondoTransferService';
import { mesLancamentoUcondo, rotuloMes } from '../../utils/mesUcondo.js';
import './LeituraFotoModal.css';

// Helper de sanitização resiliente a acentos para nomes de diretórios/arquivos
const sanitizeName = (name) => {
  if (!name) return 'Desconhecido';
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]/g, '_');
};

const normalizarServicoLocal = (servico) => {
  return String(servico || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
};

const obterAbaExclusivaDoCondominio = (leitura) => {
  const servicos = obterServicosAtivos(leitura);
  return servicos.length === 1 ? servicos[0] : null;
};

const gerarChaveLeituraLocal = (condominioId, unidadeId, servico) => {
  const condominio = String(condominioId || '').trim();
  const unidade = String(unidadeId || '').trim();
  const servicoKey = normalizarServicoLocal(servico);

  if (!condominio || !unidade || !servicoKey) {
    return null;
  }

  return `${condominio}_${unidade}_${servicoKey}`;
};

/**
 * Lê o valor atual digitado para uma unidade/serviço de leiturasValores,
 * tolerando tanto a chave plana ("A-101_agua") quanto a aninhada (["A-101"]["agua"]).
 * Usa normalizarServicoLocal para garantir que "AGUA", "Água" etc. encontrem "agua".
 */
const obterLeituraAtualLocal = (leiturasValores, unidadeId, servico) => {
  const unidade = String(unidadeId || '').trim();
  const servicoKey = normalizarServicoLocal(servico); // normaliza p/ minúsculo sem acentos
  if (!unidade || !servicoKey) return null;
  const val =
    leiturasValores[`${unidade}_${servicoKey}`]   // chave plana (gravada pelo handleSaveReading)
    ?? leiturasValores[unidade]?.[servicoKey]      // chave aninhada (gravada pelo verificarFotosSalvas)
    ?? null;
  return (val === '' ? null : val);
};



const formatarLeituraLocal = (valor) => formatarLeitura4Casas(valor);

/**
 * Helper canônico de normalização numérica para leituras.
 */
const parseLeituraNum = (valor) => parseLeituraNumerica(valor);

/**
 * Lê o valor atual de uma leitura DIRETAMENTE do localStorage (fonte persistida).
 * Esta é a mesma fonte que restaura o campo quando o usuário sai e volta ao apartamento.
 * @param {string} condominioId - ID do condomínio (leitura.id)
 * @param {string} unidadeId   - Identificador da unidade (ex: "A-101")
 * @param {string} servico     - Serviço (qualquer case: "agua", "AGUA", "Água")
 * @returns {string|null} valor formatado ou null se não existir
 */
const obterLeituraAtualPersistida = (condominioId, unidadeId, servico) => {
  const chaveLocal = gerarChaveLeituraLocal(condominioId, unidadeId, servico);
  if (!chaveLocal) return null;
  const valor = armazenamentoOffline.getItem(`valor_${chaveLocal}`);
  if (valor === null || valor === undefined || valor === '') return null;
  return valor;
};

const UnidadeCard = ({ apto, concluido, thumbnail, leituraAnterior, onLongPress, onClick }) => {
  const pressTimer = useRef(null);
  const pointerStartPos = useRef(null);
  const hasFiredRef = useRef(false);
  const [isPressed, setIsPressed] = useState(false);

  const clearLongPressTimer = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    setIsPressed(false);
  };

  const startLongPress = (e) => {
    if (!concluido && !thumbnail) return;

    pointerStartPos.current = {
      x: e.clientX ?? (e.touches?.[0]?.clientX || 0),
      y: e.clientY ?? (e.touches?.[0]?.clientY || 0)
    };
    hasFiredRef.current = false;
    setIsPressed(true);

    if (navigator.vibrate) navigator.vibrate(50);

    pressTimer.current = setTimeout(() => {
      hasFiredRef.current = true;
      setIsPressed(false);
      if (navigator.vibrate) navigator.vibrate(100);
      onLongPress(apto);
    }, 800);
  };

  const handlePointerDown = (e) => startLongPress(e);

  const handlePointerMove = (e) => {
    if (!pointerStartPos.current) return;
    const clientX = e.clientX ?? (e.touches?.[0]?.clientX || 0);
    const clientY = e.clientY ?? (e.touches?.[0]?.clientY || 0);
    const diffX = Math.abs(clientX - pointerStartPos.current.x);
    const diffY = Math.abs(clientY - pointerStartPos.current.y);

    if (diffY > 10 || diffX > 10) {
      clearLongPressTimer();
      pointerStartPos.current = null;
    }
  };

  const handlePointerCancel = () => {
    clearLongPressTimer();
    pointerStartPos.current = null;
  };

  const handleClick = (e) => {
    if (hasFiredRef.current) {
      e.preventDefault();
      e.stopPropagation();
      hasFiredRef.current = false;
      return;
    }
    onClick(apto, concluido);
  };

  const handleImageClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (hasFiredRef.current) {
      hasFiredRef.current = false;
      return;
    }
    onClick(apto, concluido);
  };

  return (
    <button
      id={`card-unidade-${apto}`}
      type="button"
      className={`btn-apto-simples ${concluido ? 'concluido' : ''}`}
      style={{ touchAction: 'pan-y' }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerCancel}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={handlePointerCancel}
      onTouchEnd={handlePointerCancel}
      onMouseUp={handlePointerCancel}
      onMouseLeave={handlePointerCancel}
      onClick={handleClick}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      <span className="apto-number">{apto}</span>
      {thumbnail || concluido ? (
        <div className="concluido-container">
          {thumbnail ? (
            <img
              src={thumbnail}
              alt="Preview"
              className="unit-miniature"
              style={{ opacity: isPressed ? 0.5 : 1, transition: 'opacity 0.2s' }}
              onClick={handleImageClick}
            />
          ) : (
            <div className="unit-sync-done-icon">
              <CheckCircle size={22} color="#16a34a" />
            </div>
          )}
          <div className="concluido-label" style={!concluido ? { color: '#b45309' } : {}}>
            {concluido ? <><CheckCircle size={12} /> ✓ OK</> : 'Leitura pendente'}
          </div>
        </div>
      ) : (
        <div className="camera-placeholder" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <CameraIcon size={20} />
          <span>Fotografar</span>
          {leituraAnterior !== undefined && leituraAnterior !== null && (
            <span style={{ fontSize: '10px', color: '#64748b', marginTop: '4px' }}>
              Ant: {formatarLeituraLocal(leituraAnterior)}
            </span>
          )}
        </div>
      )}
    </button>
  );
};

const LeituraFotoModal = ({ isOpen, onClose, leitura }) => {
  const [semMedidor, setSemMedidor] = useState({});
  const [configurandoMedidor, setConfigurandoMedidor] = useState(false);
  useEffect(() => {
    if (!isOpen || !leitura?.id) return;
    let ativo = true;
    setSemMedidor(lerUnidadesSemMedidor(leitura.id));
    carregarUnidadesSemMedidor(leitura.id).then(mapa => { if (ativo) setSemMedidor(mapa); })
      .catch(() => {}); // Offline: mantém a última configuração confirmada da conta.
    return () => { ativo = false; };
  }, [isOpen, leitura?.id]);
  const semMedidorNoServico = (unidade, srv) => semMedidor[String(unidade)]?.includes(srv.toUpperCase()) === true;
  const configurarMedidor = async (unidade, srv, dispensada) => {
    setConfigurandoMedidor(true);
    try {
      if (dispensada) {
        const anterior = obterLeituraAnterior(leitura.id, unidade, srv);
        const atual = parseLeituraNum(obterLeituraAtualPersistida(leitura.id, unidade, srv));
        if ((anterior !== null && anterior !== 0) || (atual !== null && atual !== 0)) {
          throw new Error('Esta unidade possui leitura diferente de zero. Confira antes de marcar como sem medidor.');
        }
        if (!await customConfirm(`A unidade ${unidade} não possui medidor de ${srv.toUpperCase()}? Ela ficará com zero, sem exigir foto nos próximos meses.`)) return;
      }
      setSemMedidor(await definirUnidadeSemMedidor(leitura.id, unidade, srv, dispensada));
    } catch (erro) { await customAlert(erro.message || 'Não foi possível salvar a configuração.'); }
    finally { setConfigurandoMedidor(false); }
  };
  // 1. DECLARAÇÃO DE TODOS OS HOOKS NO TOPO ABSOLUTO
  const [fotosCapturadas, setFotosCapturadas] = useState({});
  const origensFotosRef = useRef({});
  const [concluidosMemoria, setConcluidosMemoria] = useState({});
  const [avisoEnvioUcondo, setAvisoEnvioUcondo] = useState(null);
  const [leiturasValores, setLeiturasValores] = useState({});
  const [exportando, setExportando] = useState(false);
  const [torreAtiva, setTorreAtiva] = useState(null);
  const [tipoMedicaoAtivo, setTipoMedicaoAtivo] = useState(
    () => obterAbaExclusivaDoCondominio(leitura) || 'agua'
  );
  const [isManageModalOpen, setIsManageModalOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [activeApto, setActiveApto] = useState(null);
  const [unidadesCarregadas, setUnidadesAtualizadas] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [mensagemSucesso, setMensagemSucesso] = useState('');
  const [customCameraOpen, setCustomCameraOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [hydrationCounter, setHydrationCounter] = useState(0);
  const toastTimeoutRef = useRef(null);
  const fileInputRef = useRef(null);
  const servicosAtivos = useMemo(
    () => obterServicosAtivos(leitura),
    [leitura?.tipoLeitura, leitura?.tipo_leitura]
  );

  // Fonte única da leitura anterior exibida: recalcula imediatamente para o
  // serviço ativo e nunca reaproveita o mapa de outra aba.
  const todasLeiturasAnteriores = useMemo(() => {
    if (!isOpen || !leitura) return {};

    const condId = leitura?.id || leitura?.condominio_id;
    try {
      return obterMapaLeiturasAnteriores(condId, tipoMedicaoAtivo);
    } catch (_) {
      return {};
    }
  }, [isOpen, leitura, tipoMedicaoAtivo, hydrationCounter]);

  // Evita que a tela pinte a aba Água durante a leitura assíncrona dos dados
  // quando o condomínio já está configurado exclusivamente para Energia/Gás.
  useLayoutEffect(() => {
    if (!isOpen || !leitura) return;
    const abaExclusiva = obterAbaExclusivaDoCondominio(leitura);
    if (abaExclusiva) setTipoMedicaoAtivo(abaExclusiva);
  }, [isOpen, leitura]);

  useEffect(() => {
    if (isOpen && activeApto) {
      const modal = document.querySelector('.leitura-modal-overlay');
      if (modal) {
        modal.scrollTo({
          top: 0,
          behavior: 'smooth'
        });
      }
    }
  }, [isOpen, activeApto]);

  // Listener para hidratar a tela caso a sincronização de background aconteça enquanto o modal está aberto
  useEffect(() => {
    const condId = leitura?.id || leitura?.condominio_id;
    const handleHydration = (event) => {
      if (String(event?.detail?.condId) === String(condId)) {
        setHydrationCounter(prev => prev + 1);
      }
    };
    window.addEventListener('offline_cache_hydrated', handleHydration);
    return () => window.removeEventListener('offline_cache_hydrated', handleHydration);
  }, [leitura]);

  const exibirToastSucesso = (mensagem = 'Salvo offline com sucesso!') => {
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
    }
    setMensagemSucesso(mensagem);
    toastTimeoutRef.current = setTimeout(() => {
      setMensagemSucesso('');
      toastTimeoutRef.current = null;
    }, 2500);
  };

  const handleImportarPlanilhaRapida = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsProcessing(true);
      const condId = leitura?.id || leitura?.condominio_id;
      const buffer = await file.arrayBuffer();

      const resultado = await UCondoImportService.atualizarUnidadesCondominio(
        condId,
        buffer,
        unidadesCarregadas,
        leitura?.nome || ''
      );

      if (resultado) {
        const novasUnidades = Array.isArray(resultado) ? resultado : (resultado.unidades || []);
        if (novasUnidades.length > 0) {
          setUnidadesAtualizadas(novasUnidades);

          const servicoMsg = resultado.servico ? ` (${resultado.servico})` : '';
          const leiturasMsg = resultado.totalLeituras ? ` com ${resultado.totalLeituras} leituras anteriores importadas` : '';
          exibirToastSucesso(resultado.totalZeradas
            ? `Leitura anterior de gás definida como 0,0000 em ${resultado.totalZeradas} unidades.`
            : `Planilha importada${servicoMsg}${leiturasMsg}!`);
        }
      }
    } catch (err) {
      await customAlert('Erro ao processar a planilha: ' + err.message);
    } finally {
      if (e.target) e.target.value = '';
      setIsProcessing(false);
    }
  };

  const dispararSeletorPlanilha = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const storageKey = useMemo(() => `unidades_${leitura?.id || 'default'}`, [leitura?.id]);

  useEffect(() => {
    if (isOpen && leitura) {
      const carregarDadosIniciais = async () => {
        try {
          const cicloCondId = leitura?.id || leitura?.condominio_id;
          if (!armazenamentoOffline.getItem(`ciclo_mensal_${cicloCondId}`)) {
            await cicloMensalService.processar({ condominio: leitura, mesAtual: getCurrentMonthKey() });
          }
          // 1. Carregar status das fotos salvas no FS
          verificarFotosSalvas();

          const condId = leitura?.id || leitura?.condominio_id;
          // Restauração silenciosa: reconstrói a gaveta local se o app foi reinstalado
          sincronizarLeiturasNuvemParaLocal(condId).catch(() => {});

          let unidadesParaCarregar = [];

          // 2. Tentar carregar do Filesystem (Permanente)
          try {
            const fileName = `unidades_${condId}.json`;
            const fileResult = await Filesystem.readFile({
              path: fileName,
              directory: Directory.Data,
              encoding: Encoding.UTF8
            });
            if (fileResult.data) {
              unidadesParaCarregar = JSON.parse(fileResult.data);
            }
          } catch (fsError) {
          }

          // 3. Fallback para localStorage se FS falhar
          if (unidadesParaCarregar.length === 0) {
            const salvas = armazenamentoOffline.getItem(`unidades_${condId}`);
            if (!salvas && storageKey) {
                const oldSalvas = armazenamentoOffline.getItem(storageKey);
                if (oldSalvas) unidadesParaCarregar = JSON.parse(oldSalvas);
            } else if (salvas) {
              unidadesParaCarregar = JSON.parse(salvas);
            }
          }

          // 4. Se ainda vazio, tentar Supabase
          if (unidadesParaCarregar.length === 0 && supabase && condId) {
            const { data: unidadesData, error: supaErr } = await supabase
              .from('unidades')
              .select('*')
              .eq('condominio_id', condId);

            if (!supaErr && unidadesData && unidadesData.length > 0) {
              unidadesParaCarregar = unidadesData.map(u => u.numero || u.identificador || u.unidade);
            }
          }

          if (unidadesParaCarregar.length > 0) {
            // Normalizar, desduplicar e ordenar naturalmente antes de usar.
            // Isso autocorrige caches antigos corrompidos (ex: A-0704 antes de A-0101)
            // na primeira abertura após esta versão do app.
            const unidadesOrdenadas = ordenarUnidadesNatural(
              unidadesParaCarregar.map(u =>
                typeof u === 'object'
                  ? String(u.numero || u.identificador || u.nome || u.unidade || '').trim()
                  : String(u || '').trim()
              )
            );

            setUnidadesAtualizadas(unidadesOrdenadas);

            // Regravar o cache já na ordem correta para sanar arquivos antigos
            armazenamentoOffline.setItem(`unidades_${condId}`, JSON.stringify(unidadesOrdenadas));
            Filesystem.writeFile({
              path: `unidades_${condId}.json`,
              data: JSON.stringify(unidadesOrdenadas),
              directory: Directory.Data,
              encoding: Encoding.UTF8
            }).catch(() => {});
          } else {
            setUnidadesAtualizadas([]);
          }

          // Seleção dinâmica da aba com proteção de Race Condition:
          // Só define a aba ativa após ter certeza que a estrutura do condomínio está na memória local
          const tipoLeituraStr = String(leitura?.tipoLeitura || leitura?.tipo_leitura || '')
            .toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, ''); // limpa acentos

          let abaInicial = 'agua';

          if (tipoLeituraStr === 'somente gas' || tipoLeituraStr === 'gas') {
            abaInicial = 'gas';
          } else if (tipoLeituraStr === 'somente agua' || tipoLeituraStr === 'agua') {
            abaInicial = 'agua';
          } else {
            const temAguaDb = tipoLeituraStr.includes('agua');
            const temGasDb = tipoLeituraStr.includes('gas');
            const temEnergiaDb = tipoLeituraStr.includes('energia');

            const parseCheck = (key) => {
              try {
                const str = armazenamentoOffline.getItem(key);
                if (!str) return false;
                const arr = JSON.parse(str);
                return Array.isArray(arr) && arr.length > 0;
              } catch(e) { return false; }
            };

            const temAguaPlanilha = parseCheck(`leituras_anteriores_${condId}_AGUA`);
            const temGasPlanilha = parseCheck(`leituras_anteriores_${condId}_GAS`);
            const temEnergiaPlanilha = parseCheck(`leituras_anteriores_${condId}_ENERGIA`);

            // O tipo explícito do condomínio tem prioridade sobre gavetas
            // antigas de outro serviço. Ex.: Energia configurada não pode
            // voltar para Água só porque existe uma planilha de Água salva.
            if (temEnergiaDb && !temAguaDb && !temGasDb) {
              abaInicial = 'energia';
            } else if (temAguaDb || temAguaPlanilha) {
              abaInicial = 'agua';
            } else if (temGasDb || temGasPlanilha) {
              abaInicial = 'gas';
            } else if (temEnergiaDb || temEnergiaPlanilha) {
              abaInicial = 'energia';
            }
          }

          setTipoMedicaoAtivo(abaInicial);
        } catch (error) {
        }
      };

      carregarDadosIniciais();
    }
  }, [isOpen, leitura, storageKey]);

  // Lógica de processamento de unidades e torres
  // listaCompleta é a FONTE CANÔNICA para renderização, validação e exportação.
  // ordenarUnidadesNatural garante que a ordem seja sempre alfanumérica correta,
  // independente da ordem salva no cache (corrige caches antigos durante o uso).
  const { unidadesPorTorre, torres, listaCompleta } = useMemo(() => {
    const mapa = {};
    const listaRaw = unidadesCarregadas.length > 0 ? unidadesCarregadas : (leitura?.unidades || []);

    // Aplicar ordenação natural como última linha de defesa (cobre todos os caminhos de entrada)
    const listaOrdenada = ordenarUnidadesNatural(
      listaRaw.map(u =>
        typeof u === 'object'
          ? String(u.numero || u.identificador || u.nome || u.unidade || '').trim()
          : String(u || '').trim()
      )
    );

    listaOrdenada.forEach(unidadeFormatada => {
      try {
        if (!unidadeFormatada) return;

        const match = unidadeFormatada.match(/^([A-Za-z0-9]+)-/);

        if (match) {
          const prefix = match[1];
          let label = '';
          if (/^\d+$/.test(prefix)) label = `Bloco ${prefix}`;
          else if (prefix.toUpperCase() === 'AP') label = 'Geral';
          else label = `Torre ${prefix}`;

          if (!mapa[label]) mapa[label] = [];
          mapa[label].push(unidadeFormatada);
        } else {
          if (!mapa['Geral']) mapa['Geral'] = [];
          mapa['Geral'].push(unidadeFormatada);
        }
      } catch (err) {
      }
    });

    const listaTorres = Object.keys(mapa).sort();
    let finalTorres = [...listaTorres];
    if (finalTorres.length > 1) finalTorres = ['Todas', ...finalTorres];
    else if (finalTorres.length === 1 && finalTorres[0] === 'Geral') finalTorres = ['Torre Única'];
    else if (finalTorres.length === 0) finalTorres = ['Torre Única'];

    return {
      unidadesPorTorre: mapa,
      torres: finalTorres,
      listaCompleta: listaOrdenada
    };
  }, [leitura, unidadesCarregadas]);

  useEffect(() => {
    if (torres.length > 0 && !torreAtiva) {
      setTorreAtiva(torres[0]);
    }
  }, [torres, torreAtiva]);

  // Filtro de exibição dinâmico
  const unidadesExibidas = useMemo(() => {
    if (torreAtiva === 'Todas' || torreAtiva === 'Torre Única' || !torreAtiva) {
      return listaCompleta;
    }
    return unidadesPorTorre[torreAtiva] || [];
  }, [torreAtiva, unidadesPorTorre, listaCompleta]);

  // Foto preservada com leitura pendente não representa uma unidade concluída.
  const unidadesConcluidasCount = useMemo(() => {
    return unidadesExibidas.filter(apto =>
      semMedidorNoServico(apto, tipoMedicaoAtivo) || Boolean(concluidosMemoria[apto]?.[tipoMedicaoAtivo])
    ).length;
  }, [unidadesExibidas, concluidosMemoria, tipoMedicaoAtivo, semMedidor]);

  // 2. FUNÇÕES AUXILIARES E HANDLERS
  const verificarFotosSalvas = async () => {
    if (!leitura?.id) return;
    try {

      const safeCondName = sanitizeName(leitura.nome);
      const pastaCondominio = `FastLeituras/${safeCondName}`;

      const capturadas = {};
      const valoresSalvos = {};
      const falhasBackup = [];

      // Restaura somente referências do ciclo ativo, inclusive fotos sem leitura.
      // Não varre o backup histórico após a finalização do mês.
      const fotosPermanentes = await FotoLeituraService.listarFotosAtivas(leitura.id);
      for (const foto of fotosPermanentes) {
        if (!capturadas[foto.unidade]) capturadas[foto.unidade] = {};
        capturadas[foto.unidade][foto.servico] = foto.webUrl;
      }

      if (!cicloJaFinalizado(leitura.id)) {
        // 1. LER DA NOVA PASTA (Organizada)
        try {
          const { files: pastaFiles } = await Filesystem.readdir({
            path: pastaCondominio,
            directory: Directory.Cache
          });

          for (const fileObj of pastaFiles) {
            const fileName = fileObj.name || fileObj;
            if (fileName.endsWith('.jpg')) {
              const match = fileName.match(/^Apto(.+)_([a-zA-Z]+)\.jpg$/);
              if (match) {
                const unidade = match[1];
                const servico = match[2].toLowerCase();
                const fullPath = `${pastaCondominio}/${fileName}`;

                if (capturadas[unidade]?.[servico]) continue;
                const chaveLocal = gerarChaveLeituraLocal(leitura.id, unidade, servico);
                origensFotosRef.current[chaveLocal] = { path: fullPath, directory: Directory.Cache };
                try {
                  await FotoLeituraService.garantirFoto({
                    chaveLocal,
                    condominioNome: leitura.nome,
                    fileName,
                    origem: { path: fullPath, directory: Directory.Cache },
                  });
                } catch (err) {
                  falhasBackup.push(`${unidade} (${servico.toUpperCase()})`);
                }

                const fileUriResult = await Filesystem.getUri({
                  path: fullPath,
                  directory: Directory.Cache
                });
                const webUrl = Capacitor.convertFileSrc(fileUriResult.uri);

                if (!capturadas[unidade]) capturadas[unidade] = {};
                capturadas[unidade][servico] = webUrl;

                if (chaveLocal) {
                  const localVal = armazenamentoOffline.getItem(`valor_${chaveLocal}`);
                  if (localVal) {
                    if (!valoresSalvos[unidade]) valoresSalvos[unidade] = {};
                    valoresSalvos[unidade][servico] = formatarLeituraLocal(localVal);
                    valoresSalvos[`${unidade}_${servico}`] = formatarLeituraLocal(localVal);
                  }
                }
              }
            }
          }
        } catch (err) {
        }

        // 2. LER DO PADRÃO ANTIGO (Fallback na Raiz)
        const filesAntigos = await StorageService.listFiles(`leitura_foto_${leitura.id}_`);
        for (const fileName of filesAntigos) {
          const partes = fileName.replace('.jpg', '').split('_');
          if (partes.length >= 6) {
            const unidade = partes[3];
            const servico = partes[4].toLowerCase();

            try {
              // Se já achou na nova pasta, ignora o antigo
              if (capturadas[unidade]?.[servico]) continue;

              const chaveLocal = gerarChaveLeituraLocal(leitura.id, unidade, servico);
              origensFotosRef.current[chaveLocal] = { path: fileName, directory: Directory.Data };
              try {
                await FotoLeituraService.garantirFoto({
                  chaveLocal,
                  condominioNome: leitura.nome,
                  fileName: `Apto${unidade}_${servico.toUpperCase()}.jpg`,
                  origem: { path: fileName, directory: Directory.Data },
                });
              } catch (err) {
                falhasBackup.push(`${unidade} (${servico.toUpperCase()})`);
              }

              const fileUriResult = await Filesystem.getUri({
                path: fileName,
                directory: Directory.Data
              });
              const webUrl = Capacitor.convertFileSrc(fileUriResult.uri);

              if (!capturadas[unidade]) capturadas[unidade] = {};
              capturadas[unidade][servico] = webUrl;

              if (chaveLocal) {
                const localVal = armazenamentoOffline.getItem(`valor_${chaveLocal}`);
                if (localVal) {
                  if (!valoresSalvos[unidade]) valoresSalvos[unidade] = {};
                  valoresSalvos[unidade][servico] = formatarLeituraLocal(localVal);
                  valoresSalvos[`${unidade}_${servico}`] = formatarLeituraLocal(localVal);
                }
              }
            } catch (readErr) {
            }
          }
        }

      }

      // Varre também todo o localStorage para garantir que qualquer valor salvo (mesmo sem foto física) seja carregado
      try {
        for (const key of armazenamentoOffline.chaves()) {
          if (key && key.startsWith(`valor_${leitura.id}_`)) {
            // Formato: valor_{leitura.id}_{unidadeId}_{tipoMedicao}
            const resto = key.replace(`valor_${leitura.id}_`, '');
            const lastUnderscore = resto.lastIndexOf('_');
            if (lastUnderscore !== -1) {
              const unidade = resto.substring(0, lastUnderscore);
              const servico = resto.substring(lastUnderscore + 1).toLowerCase();
              const val = armazenamentoOffline.getItem(key);
              if (val) {
                if (!valoresSalvos[unidade]) valoresSalvos[unidade] = {};
                valoresSalvos[unidade][servico] = formatarLeituraLocal(val);
                valoresSalvos[`${unidade}_${servico}`] = formatarLeituraLocal(val);
              }
            }
          }
        }
      } catch (e) {
      }

      setFotosCapturadas(capturadas);
      setLeiturasValores(valoresSalvos);

      // Carrega a memória persistente de unidades concluídas salvas no localStorage
      const concluidosSalvos = {};
      try {
        for (const key of armazenamentoOffline.chaves()) {
          if (key && key.startsWith(`concluido_${leitura.id}_`) && armazenamentoOffline.getItem(key) === 'true') {
            // Formato: concluido_{leitura.id}_{unidadeId}_{tipoMedicao}
            const identidade = key.slice(`concluido_${leitura.id}_`.length);
            const separador = identidade.lastIndexOf('_');
            if (separador > 0) {
              const unidade = identidade.slice(0, separador);
              const servico = identidade.slice(separador + 1).toLowerCase();
              if (!concluidosSalvos[unidade]) concluidosSalvos[unidade] = {};
              concluidosSalvos[unidade][servico] = Boolean(valoresSalvos[unidade]?.[servico]);
            }
          }
        }
      } catch (e) {
      }
      setConcluidosMemoria(concluidosSalvos);

      if (falhasBackup.length) {
        await customAlert(
          `Estas fotos ainda estão no armazenamento temporário, mas o backup permanente falhou: ${falhasBackup.join(', ')}.\n\nVerifique o espaço no aparelho e tente salvar a leitura novamente.`,
          'Backup da foto pendente'
        );
      }

    } catch (err) {
      setFotosCapturadas({});
      setLeiturasValores({});
      setConcluidosMemoria({});
      await customAlert('Não foi possível carregar as fotos salvas no aparelho: ' + err.message, 'Erro ao carregar fotos');
    }
  };

  const handleUnitClick = (apto) => {
    if (semMedidorNoServico(apto, tipoMedicaoAtivo)) {
      void customAlert('Unidade sem medidor: leitura zero e foto dispensada. Altere em Unidades sem medidor se necessário.');
      return;
    }
    setActiveApto(apto);
    // Verifica se realmente existe a foto no estado local
    const temFoto = fotosCapturadas[apto] && fotosCapturadas[apto][tipoMedicaoAtivo];

    if (temFoto) {
      setIsPreviewOpen(true);
    } else {
      // Se não tem foto (mesmo se 'concluido' constar no render/storage),
      // força a reabertura da câmera
      handleDispararCamera(apto);
    }
  };

  const handleExcluirFoto = async (overrideApto = null, skipConfirm = false) => {
    if (!skipConfirm) {
      if (!await customConfirmDestrutivo('Deseja realmente excluir esta foto e as evidências locais?', 'Excluir Foto')) return;
    }

    try {
      const unidadeId = String(overrideApto || activeApto).trim();
      const tipoServico = tipoMedicaoAtivo.toUpperCase();
      const servicoKey = tipoMedicaoAtivo.toLowerCase();

      // 1. LIMPEZA IMEDIATA (LOCAL-FIRST) PARA NÃO BLOQUEAR A UI
      armazenamentoOffline.removeItem(`valor_${leitura.id}_${unidadeId}_${tipoMedicaoAtivo}`);
      armazenamentoOffline.removeItem(`valor_${leitura.id}_${unidadeId}_${tipoServico}`);
      armazenamentoOffline.removeItem(`concluido_${leitura.id}_${unidadeId}_${servicoKey}`);
      armazenamentoOffline.removeItem(`concluido_${leitura.id}_${unidadeId}_${tipoServico}`);
      const chaveFoto = gerarChaveLeituraLocal(leitura.id, unidadeId, servicoKey);
      const fotoPathExcluida = armazenamentoOffline.getItem(`foto_path_${chaveFoto}`);
      FotoLeituraService.esquecerFoto(chaveFoto);
      delete origensFotosRef.current[chaveFoto];

      setFotosCapturadas((prev) => {
        const novo = { ...prev };
        if (novo[unidadeId]) {
          delete novo[unidadeId][tipoMedicaoAtivo];
          if (Object.keys(novo[unidadeId]).length === 0) delete novo[unidadeId];
        }
        return novo;
      });

      setConcluidosMemoria((prev) => {
        const novo = { ...prev };
        if (novo[unidadeId]) {
          delete novo[unidadeId][servicoKey];
          delete novo[unidadeId][tipoServico];
          if (Object.keys(novo[unidadeId]).length === 0) delete novo[unidadeId];
        }
        return novo;
      });

      setLeiturasValores((prev) => {
        const novo = { ...prev };
        if (novo[unidadeId]) {
          delete novo[unidadeId][tipoMedicaoAtivo];
          if (Object.keys(novo[unidadeId]).length === 0) delete novo[unidadeId];
        }
        return novo;
      });

      setIsPreviewOpen(false);
      setActiveApto(null);

      // 2. EXCLUSÃO FÍSICA DO ARQUIVO (Ainda no fluxo local, sem depender de internet)
      const safeCondName = sanitizeName(leitura.nome);
      const pastaCondominio = `FastLeituras/${safeCondName}`;
      const newFileName = `Apto${unidadeId}_${tipoServico}.jpg`;
      const fullNewPath = `${pastaCondominio}/${newFileName}`;

      try {
        await Filesystem.deleteFile({ path: fullNewPath, directory: Directory.Cache });
      } catch (e) {
        // Ignora se não existir, não deve reverter a UI
      }

      // 2b. EXCLUSÃO DO ARQUIVO PERSISTIDO NO LOTE OFFLINE (Directory.Data)
      // Isolada por condomínio atual + unidade atual + serviço atual.
      // Tolerante a arquivo inexistente — nunca quebra a interface.
      try {
        const safeCondNameOffline = filesystemService.sanitizeName(leitura.nome);
        const offlinePath = `Backups/${safeCondNameOffline}/Apto${unidadeId}_${tipoServico}.jpg`;
        for (const path of new Set([offlinePath, fotoPathExcluida].filter(Boolean))) {
          try {
            await Filesystem.deleteFile({ path, directory: Directory.Data });
          } catch (e) {}
        }
      } catch (e) {
        // Arquivo pode não existir no lote offline — ignora silenciosamente
      }

      // 3. SINCRONIZAÇÃO EM BACKGROUND (Arquivos Antigos, Fila e Supabase)
      (async () => {
        try {
          const filesAntigos = await StorageService.listFiles(`leitura_foto_${leitura.id}_${unidadeId}_`);
          for (const file of filesAntigos) {
            if (file.toLowerCase().includes(tipoServico.toLowerCase())) {
              await StorageService.deleteFile(file);
            }
          }

          const condominioIdAtual = String(leitura?.id ?? leitura?.condominio_id ?? '').trim();
          const condominioNomeAtual = String(leitura?.nome ?? '').trim().toLowerCase();

          ['fila_sync_auto', 'leituras_pendentes'].forEach((key) => {
            const raw = armazenamentoOffline.getItem(key);
            if (raw) {
              const filaAtual = JSON.parse(raw);
              if (Array.isArray(filaAtual) && filaAtual.length > 0) {
                const filaFiltrada = filaAtual.filter((item) => {
                  const itemCondominioId = String(item.condominio_id ?? item.condominioId ?? '').trim();
                  const itemCondominioNome = String(item.condominio_nome ?? item.condominioNome ?? '').trim().toLowerCase();
                  const mesmoCondominio = itemCondominioId && condominioIdAtual
                    ? itemCondominioId === condominioIdAtual
                    : !!(itemCondominioNome && condominioNomeAtual && itemCondominioNome === condominioNomeAtual);
                  const mesmaUnidade = String(item.unidade_id ?? '') === unidadeId || String(item.unidadeId ?? '') === unidadeId;
                  const mesmoServico = (item.servico ?? item.tipoServico ?? '').toUpperCase() === tipoServico;
                  return !(mesmoCondominio && mesmaUnidade && mesmoServico);
                });
                armazenamentoOffline.setItem(key, JSON.stringify(filaFiltrada));
              }
            }
          });

          if (supabase && leitura?.nome) {
            const { data: authData } = await supabase.auth.getUser();
            const userId = authData?.user?.id;
            if (userId) {
              await supabase
                .from('leituras_detalhes')
                .delete()
                .eq('condominio_nome', leitura.nome)
                .eq('leiturista_id', userId)
                .eq('unidade_id', unidadeId)
                .eq('servico', tipoServico);
            }
          }
        } catch (bgErr) {
          console.error('Erro em background ao limpar dados remotos/sync da foto:', bgErr);
        }
      })();

    } catch (err) {
      console.error('Erro ao excluir foto:', err);
      await customAlert('Ocorreu um erro ao excluir a foto. Tente novamente.');
    }
  };

  const handleSaveReading = async (valor, fotoUrlOverride = null, fileNameOverride = null) => {
    try {
      const unidadeId = String(activeApto).trim();
      const fotoUrl = fotoUrlOverride || fotosCapturadas[unidadeId]?.[tipoMedicaoAtivo];

      if (!fotoUrl || fotoUrl.trim() === '') {
        await customAlert('Falha ao processar a foto. A imagem não foi anexada corretamente.');
        return false;
      }

      if (!valor) {
        throw new Error('Valor da leitura ausente.');
      }

      const newFileName = `Apto${unidadeId}_${tipoMedicaoAtivo.toUpperCase()}.jpg`;

      const condId = leitura?.id || leitura?.condominio_id;
      const chaveLocal = gerarChaveLeituraLocal(condId, unidadeId, tipoMedicaoAtivo);
      const localFileName = await FotoLeituraService.garantirFoto({
        chaveLocal,
        condominioNome: leitura.nome,
        fileName: fileNameOverride || newFileName,
        base64: fotoUrl.startsWith('data:image/') ? fotoUrl : null,
        origem: origensFotosRef.current[chaveLocal] || {
          path: `FastLeituras/${sanitizeName(leitura.nome)}/${newFileName}`,
          directory: Directory.Cache,
        },
      });
      const valorNumerico = parseLeituraNum(valor);

      if (valorNumerico === null) {
        throw new Error('Valor da leitura ausente ou inválido.');
      }

      // ── FASE 2: Validação leitura atual < anterior ──────────────────────
      // Resolve a leitura anterior canônica pela mesma fonte unificada que alimenta a UI
      (() => {
        try {
          const leitAnt = obterLeituraAnterior(condId, unidadeId, tipoMedicaoAtivo);
          if (leitAnt === null) return; // sem baseline: primeira leitura, permitir
          // Validação: bloquear somente se estritamente menor
          if (Math.round(valorNumerico * 10000) < Math.round(leitAnt * 10000)) {
            // Usa IIFE async para aguardar e depois retornar sinalizando bloqueio
            // Não é possível retornar de dentro de IIFE, então lança exceção especial
            throw Object.assign(new Error('LEITURA_MENOR_QUE_ANTERIOR'), {
              leituraAnterior: leitAnt,
              leituraAtual: valorNumerico,
            });
          }
        } catch (e) {
          if (e.message === 'LEITURA_MENOR_QUE_ANTERIOR') throw e;
          // Outros erros (parse, localStorage): não bloquear
        }
      })();
      // ────────────────────────────────────────────────────────────────────

      // O salvamento diário não deve rotacionar a leitura anterior. A leitura anterior fica INTACTA.

      // OFFLINE-FIRST DESACOPLADO: O salvamento no modal unitário guarda apenas no estado local.
      // O enfileiramento oficial para sync (salvarLeituraOffline) ocorrerá APENAS no Salvar Leituras (Global).

      // NOVO: Persiste no LocalStorage (Garantia de Sobrevivência)
      try {
        const chaveStorage = `leituras_anteriores_${condId}`;
        const str = armazenamentoOffline.getItem(chaveStorage);
        if (str) {
          let arr = JSON.parse(str);
          if (Array.isArray(arr)) {
            arr = deduplicarGavetaAnteriores(arr);
            const idx = arr.findIndex(l => String(l.unidade).trim() === String(unidadeId));
            if (idx !== -1) {
              arr[idx] = {
                ...arr[idx],
                leitura_atual: valorNumerico
              };
            } else {
              arr.push({
                unidade: String(unidadeId).trim(),
                leitura_atual: valorNumerico
              });
            }
            armazenamentoOffline.setItem(chaveStorage, JSON.stringify(arr));
          }
        }
      } catch(e) {
        console.error("Erro ao atualizar localStorage", e);
      }

      if (!chaveLocal) {
        console.error(
          '[LEITURA LOCAL] Não foi possível gerar a chave de persistência'
        );
      } else {
        armazenamentoOffline.setItem(
          `valor_${chaveLocal}`,
          String(valorNumerico)
        );
        armazenamentoOffline.setItem(
          `concluido_${chaveLocal}`,
          'true'
        );
        armazenamentoOffline.removeItem(`foto_pendente_${chaveLocal}`);
        if (localFileName) {
          armazenamentoOffline.setItem(
            `foto_path_${chaveLocal}`,
            localFileName
          );
          armazenamentoOffline.setItem(
            `foto_directory_${chaveLocal}`,
            'DATA'
          );
        }
      }

      // Só confirma na interface depois que foto e leitura estão persistidas.
      setConcluidosMemoria(prev => ({
        ...prev,
        [unidadeId]: { ...(prev[unidadeId] || {}), [tipoMedicaoAtivo]: true }
      }));
      setLeiturasValores(prev => ({
        ...prev,
        [unidadeId]: { ...(prev[unidadeId] || {}), [tipoMedicaoAtivo]: valor },
        [`${unidadeId}_${tipoMedicaoAtivo}`]: valor
      }));
      exibirToastSucesso();
      setIsPreviewOpen(false);
      setActiveApto(null);
      return true;

    } catch (error) {
      if (error.message === 'LEITURA_MENOR_QUE_ANTERIOR') {
        const fmtAnt = String(error.leituraAnterior).replace('.', ',');
        const fmtAt  = String(error.leituraAtual).replace('.', ',');
        await customAlert(
          `A leitura atual não pode ser menor que a leitura anterior.\n\nLeitura anterior: ${fmtAnt}\nLeitura informada: ${fmtAt}\n\nCorrija o valor antes de continuar.`,
          'Leitura inválida'
        );
        // A foto já está preservada; a leitura inválida continua sem conclusão.
        return false;
      }
      await customAlert('❌ Erro inesperado ao salvar: ' + error.message);
      return false;
    }
  };

  // Dispara a Câmera Nativa do Sistema Operacional (Sem recortes e sem PWA UI)
  const handleDispararCamera = async (aptoAlvo) => {
    const apto = aptoAlvo || activeApto;
    if (!apto || isProcessing) return;
    setActiveApto(apto);

    try {
      FotoLeituraService.verificarSubstituicao({
        chaveLocal: gerarChaveLeituraLocal(leitura.id, apto, tipoMedicaoAtivo),
        condominioId: leitura.id,
        unidadeId: apto,
        servico: tipoMedicaoAtivo,
      });
      const photo = await Camera.getPhoto({
        quality: 30, // Compressão máxima para otimizar disco e banda (reduz a foto severamente)
        allowEditing: false,
        resultType: CameraResultType.DataUrl, // <-- GARANTE BASE64 NO CAPACITOR
        source: CameraSource.Camera, // <-- FORÇA ABRIR O APLICATIVO NATIVO DE CÂMERA
        correctOrientation: true
      });

      // Passa a foto nativa convertida para a função de carimbar
      await handleCaptureAndSave(photo.dataUrl, null, apto);
    } catch (error) {
      if (!/cancel/i.test(String(error?.message || error))) {
        await customAlert('Não foi possível capturar a foto: ' + (error?.message || error));
      }
    }
  };

  // Novo fluxo All-in-One: Captura a foto e já recebe o valor digitado
  const handleCaptureAndSave = async (base64, valorLeitura, aptoOverride = null) => {
    // Isolamento cirúrgico de ID de unidade (Impede sobrescrever de outras)
    const apto = aptoOverride || activeApto;
    if (!apto) return;

    try {
      setIsProcessing(true);

      const unidadeId = String(apto).trim();
      const tipoServico = tipoMedicaoAtivo.toUpperCase();

      const safeCondName = sanitizeName(leitura.nome);
      const pastaCondominio = `FastLeituras/${safeCondName}`;
      const fileName = `Apto${unidadeId}_${tipoServico}.jpg`;

      // 1. Carimbo de dados via Canvas com Dupla Compressão
      const dadosUnidade = {
        nome: unidadeId,
        tipoLeitura: tipoServico,
        condominioNome: leitura.nome || 'Desconhecido'
      };

      const { fotoWhatsApp, fotoBanco } = await ImageStampService.carimbarFotoComDados(base64, dadosUnidade);

      // Preserva a foto antes de abrir o campo de leitura. Erro de disco bloqueia
      // o sucesso da captura, sem fingir que existe um backup permanente.
      const chaveLocal = gerarChaveLeituraLocal(leitura.id, unidadeId, tipoMedicaoAtivo);
      await FotoLeituraService.salvarFoto({
        chaveLocal,
        condominioId: leitura.id,
        condominioNome: leitura.nome,
        unidadeId,
        servico: tipoServico,
        fileName,
        base64: fotoBanco,
        novaCaptura: true,
      });

      // A versão pesada é auxiliar. Sua falha não invalida a foto já preservada.
      let falhaCache = false;
      try {
        await CameraService.salvarFotoEmPasta(fotoWhatsApp, pastaCondominio, fileName);
      } catch (err) {
        falhaCache = true;
      }

      // 3. Limpeza de RAM imediata
      // (Variáveis de base64 agora saem de escopo naturalmente ao fechar a função)

      // 3. Sucesso parcial — fecha a câmera
      setCustomCameraOpen(false);

      // 4. Exibe a FOTO BANCO (leve), já preservada no backup permanente.
      // Isso exibe a miniatura, aguardando o usuário digitar o valor da leitura.
      setFotosCapturadas((prev) => ({
        ...prev,
        [unidadeId]: { ...(prev[unidadeId] || {}), [tipoMedicaoAtivo]: `data:image/jpeg;base64,${fotoBanco}` }
      }));
      setConcluidosMemoria(prev => ({
        ...prev,
        [unidadeId]: { ...(prev[unidadeId] || {}), [tipoMedicaoAtivo]: false },
      }));
      setLeiturasValores(prev => {
        const novo = { ...prev, [unidadeId]: { ...(prev[unidadeId] || {}) } };
        delete novo[unidadeId][tipoMedicaoAtivo];
        delete novo[`${unidadeId}_${tipoMedicaoAtivo}`];
        return novo;
      });

      // Abre automaticamente o modal de preview/digitação para a unidade capturada
      setIsPreviewOpen(true);
      if (falhaCache) {
        await customAlert('A foto foi salva no backup offline. Não foi possível salvar a cópia temporária em alta qualidade.', 'Foto preservada');
      }

      // NÃO salva a leitura automaticamente nem a marca como concluída,
      // para evitar o erro de "Valor da leitura ausente."

    } catch (error) {
      const errMsg = error?.message || JSON.stringify(error) || 'Erro desconhecido';
      await customAlert('⚠️ Erro ao processar a foto. Tente novamente.\n(Detalhe: ' + errMsg + ')');
      setCustomCameraOpen(true); // mantém câmera aberta para nova tentativa
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRetakeFoto = async () => {
    // Cancelar a câmera preserva a foto e a leitura anteriores. A substituição
    // só acontece quando uma nova captura foi gravada no backup permanente.
    setIsPreviewOpen(false);
    await handleDispararCamera(activeApto);
  };

  const handleEnviarUcondo = async () => {
    try {
      const cicloSalvo = JSON.parse(armazenamentoOffline.getItem(`ciclo_mensal_${leitura.id}`) || 'null');
      if (cicloSalvo && cicloSalvo.mes !== getCurrentMonthKey()) throw new Error('Este condomínio ainda possui um ciclo anterior aberto. Confira as pendências antes de enviar leituras do mês novo.');
      const periodo = leitura?.mesReferencia || getCurrentMonthKey();
      if (periodo !== getCurrentMonthKey()) throw new Error('Confira o mês das leituras antes de solicitar o envio.');
      const validacao = validarLeiturasLote('todos', leitura, listaCompleta, leiturasValores, fotosCapturadas);
      if (!validacao.isValid) throw new Error(`Confira a leitura e a foto da unidade ${validacao.unidade} (${validacao.servico.toUpperCase()}) antes de enviar.`);
      const owner = exigirContaOffline();
      const fila = lerFilaPersistida('fila_sync_auto');
      const ids = JSON.parse(armazenamentoOffline.getItem('leituras_db_ids') || '{}');
      const itens = [];
      for (const unidade of listaCompleta) {
        for (const srv of servicosAtivos) {
          const chaveLocal = gerarChaveLeituraLocal(leitura.id, unidade, srv);
          const servico = srv.toUpperCase();
          const dispensada = semMedidorNoServico(unidade, srv);
          const identidade = { leiturista_id: owner, condominio_id: leitura.id, unidade_id: String(unidade).trim(), servico, mes_referencia: periodo };
          const { key, id } = obterIdentificadorLeitura(identidade, fila, ids, () => crypto.randomUUID());
          ids[key] = id;
          itens.push({ ...identidade, db_id: id, condominio_nome: leitura.nome,
            sem_medidor: dispensada,
            leitura_atual: dispensada ? 0 : parseLeituraNum(obterLeituraAtualPersistida(leitura.id, unidade, srv) ?? obterLeituraAtualLocal(leiturasValores, unidade, srv)),
            data_leitura: new Date().toISOString(), fileName: dispensada ? null : `Apto${unidade}_${servico}.jpg`,
            photoPath: dispensada ? null : armazenamentoOffline.getItem(`foto_path_${chaveLocal}`),
            photoDirectory: armazenamentoOffline.getItem(`foto_directory_${chaveLocal}`) || 'DATA',
          });
        }
      }
      armazenamentoOffline.setItem('leituras_db_ids', JSON.stringify(ids));
      registrarEnvioUcondo({ userId: owner, condominioId: leitura.id, nome: leitura.nome, periodo,
        servicos: servicosAtivos.map(s => s.toUpperCase()), itens, compartilhado: leitura.compartilhado === true });
      setAvisoEnvioUcondo({ condominioId: leitura.id, mensagem: 'Envio solicitado. Acompanhe em “Envios para o uCondo” na tela principal. Você pode continuar o próximo condomínio.' });
    } catch (error) {
      await customAlert(error.message || 'Não foi possível guardar o pedido. Suas leituras e fotos foram preservadas.', 'Enviar para o uCondo');
    }
  };

  const handleExportar = () => {
    const abaExclusiva = obterAbaExclusivaDoCondominio(leitura);

    if (abaExclusiva) {
      executeExport(abaExclusiva);
    } else {
      // Condomínios mistos sempre precisam escolher o formato de exportação.
      setIsExportModalOpen(true);
    }
  };

  // FUNÇÃO MODULAR DE VALIDAÇÃO RIGOROSA ANTES DO ENVIO
  // fotosMap: mapa de fotos em memória (fotosCapturadas). Obrigatório para detectar FOTO_AUSENTE.
  const validarLeiturasLote = (scopeParam, tipoCondominioOrig, unidadesList, leiturasVal, fotosMap) => {
    const servicosPermitidos = obterServicosAtivos(tipoCondominioOrig);
    const servicosParaValidar = scopeParam === 'todos'
      ? servicosPermitidos
      : [scopeParam];

    const condId = leitura?.id || leitura?.condominio_id;

    for (const uni of unidadesList) {
      const apStr = String(uni.unidade || uni.nome || uni).trim();
      for (const srv of servicosParaValidar) {
        const srvKey = normalizarServicoLocal(srv);
        if (semMedidorNoServico(apStr, srv)) continue;

        // ── FASE 1: verificar leitura atual ───────────────────────────────
        // Consulta as mesmas fontes já existentes: estado em memória e localStorage.
        // Valor antigo sozinho NÃO é prova de conclusão — a foto ainda precisa existir.
        const val =
          leiturasVal[`${apStr}_${srvKey}`]
          ?? leiturasVal[apStr]?.[srvKey]
          ?? obterLeituraAtualPersistida(condId, apStr, srvKey);
        const numVal = parseLeituraNum(val);

        if (val === undefined || val === null || val === '' || numVal === null || Number.isNaN(numVal)) {
          return { isValid: false, motivo: 'LEITURA_AUSENTE', unidade: apStr, servico: srvKey };
        }

        // ── FASE 2: verificar evidência de foto ───────────────────────────
        // Aceita foto em memória OU foto persistida (foto_path + concluido === 'true').
        // concluidosMemoria sozinho NÃO prova existência de foto.
        // foto_path sozinho (sem concluido) NÃO prova existência de foto.
        const temFotoMemoria = Boolean(fotosMap?.[apStr]?.[srvKey]);

        const chaveLocal = gerarChaveLeituraLocal(condId, apStr, srvKey);
        const fotoPathPersistida = chaveLocal
          ? armazenamentoOffline.getItem(`foto_path_${chaveLocal}`)
          : null;
        const concluidoPersistido = chaveLocal
          ? armazenamentoOffline.getItem(`concluido_${chaveLocal}`) === 'true'
          : false;
        const temFotoPersistida = Boolean(fotoPathPersistida) && concluidoPersistido;

        const temFoto = temFotoMemoria || temFotoPersistida;

        if (!temFoto) {
          return { isValid: false, motivo: 'FOTO_AUSENTE', unidade: apStr, servico: srvKey };
        }

        // ── FASE 3: barreira atual < anterior ─────────────────────────────
        // Executada somente após leitura e foto confirmadas.
        const leitAnt = obterLeituraAnterior(condId, apStr, srv);
        if (leitAnt !== null) {
          const atFixed = Math.round(numVal * 10000);
          const antFixed = Math.round(leitAnt * 10000);
          if (atFixed < antFixed) {
            return {
              isValid: false,
              motivo: 'MENOR_QUE_ANTERIOR',
              unidade: apStr,
              servico: srvKey,
              leituraAtual: numVal,
              leituraAnterior: leitAnt,
            };
          }
        }
        // ──────────────────────────────────────────────────────────────────
      }
    }
    return { isValid: true };
  };

  const executeExport = async (scope) => {
    const cicloSalvo = JSON.parse(armazenamentoOffline.getItem(`ciclo_mensal_${leitura.id}`) || 'null');
    if (cicloSalvo && cicloSalvo.mes !== getCurrentMonthKey()) {
      await customAlert('Este condomínio ainda possui um ciclo anterior aberto. Confira as pendências e use “Limpar / Iniciar Próximo Mês” antes de enviar leituras do mês novo.');
      return;
    }
    // Etapa de diagnóstico
    let etapaAtual = 'INICIO';

    setIsExportModalOpen(false);

    // Determina serviço
    const servico = (scope && ['agua', 'gas', 'energia', 'todos'].includes(scope))
      ? scope
      : tipoMedicaoAtivo;

    if (servico !== 'todos' && !servicosAtivos.includes(servico)) {
      await customAlert(
        `Este condomínio não possui medição de ${servico.toUpperCase()}.`,
        'Serviço indisponível'
      );
      return;
    }

    const servicosParaExportar = servico === 'todos' ? servicosAtivos : [servico];

    // ------------------------
    // VALIDAÇÃO
    // ------------------------
    etapaAtual = 'VALIDACAO';
    // listaCompleta é a fonte canônica (mesma ordem usada no fluxo de exportação).
    // Nunca usar unidadesCarregadas aqui — ela pode estar desatualizada ou em ordem diferente.
    const validacao = validarLeiturasLote(
      servico,
      leitura?.tipoLeitura || leitura?.tipo_leitura,
      listaCompleta,
      leiturasValores,
      fotosCapturadas
    );
    if (!validacao.isValid) {
      if (validacao.motivo === 'MENOR_QUE_ANTERIOR') {
        const fmtAnt = String(validacao.leituraAnterior).replace('.', ',');
        const fmtAt  = String(validacao.leituraAtual).replace('.', ',');
        await customAlert(
          `A leitura atual não pode ser menor que a leitura anterior.\n\nUnidade: ${validacao.unidade} (${validacao.servico.toUpperCase()})\nLeitura anterior: ${fmtAnt}\nLeitura informada: ${fmtAt}\n\nCorrija o valor antes de continuar.`,
          'Leitura inválida'
        );
      } else if (validacao.motivo === 'FOTO_AUSENTE') {
        await customAlert(
          `A unidade ${validacao.unidade} (${validacao.servico.toUpperCase()}) possui leitura, mas ainda não possui a foto obrigatória do medidor.`,
          'Foto Pendente'
        );
      } else {
        // LEITURA_AUSENTE ou motivo não reconhecido
        await customAlert(
          `A unidade ${validacao.unidade} (${validacao.servico.toUpperCase()}) ainda não possui leitura atual preenchida.`,
          'Leitura Pendente'
        );
      }

      // Exibe o serviço exato apontado pela validação antes de localizar o card.
      setTipoMedicaoAtivo(validacao.servico);
      setTimeout(() => {
        const cardErro = document.getElementById(`card-unidade-${validacao.unidade}`);
        if (cardErro) {
          cardErro.scrollIntoView({ behavior: 'smooth', block: 'center' });
          cardErro.classList.add('highlight-pulse');
          setTimeout(() => cardErro.classList.remove('highlight-pulse'), 3000);
        }
      }, 300);
      return;
    }

    // ------------------------
    // CONFIRMAÇÃO
    // ------------------------
    etapaAtual = 'CONFIRMACAO';
    const nomeAmigavel = servico === 'todos' ? 'Consolidado (Todos)' : servico.toUpperCase();
    const mensagemConfirmacao = `Confirmar envio de ${nomeAmigavel}? Esta ação enviará os dados para o WhatsApp.`;
    const isConfirmed = await customConfirm(mensagemConfirmacao, 'Confirmação de Envio');
    if (!isConfirmed) return;

    // ------------------------
    // INÍCIO DO PROCESSAMENTO
    // ------------------------
    etapaAtual = 'INICIANDO';
    setExportando(true);

    try {
      const condId = leitura?.id || leitura?.condominio_id;

      // listaDeUnidades: fonte canônica de unidades para o loop de processarServico.
      // A promoção pertence ao fechamento de ciclo, automático ou manual.
      const listaDeUnidades = listaCompleta.map(unidade => ({ unidade: String(unidade).trim() }));

      // Confirma todas as fotos físicas antes de enfileirar a primeira leitura.
      // Uma referência antiga ou uma miniatura não pode gerar sucesso parcial silencioso.
      etapaAtual = 'CONFIRMAR_FOTOS_OFFLINE';
      const fotosPreparadas = new Map();
      for (const { unidade } of listaDeUnidades) {
        for (const srv of servicosParaExportar) {
          if (semMedidorNoServico(unidade, srv)) continue;
          const chaveLocal = gerarChaveLeituraLocal(condId, unidade, srv);
          const fileName = `Apto${unidade}_${srv.toUpperCase()}.jpg`;
          const foto = fotosCapturadas[unidade]?.[srv];
          const path = await FotoLeituraService.garantirFoto({
            chaveLocal,
            condominioNome: leitura.nome,
            fileName,
            base64: foto?.startsWith('data:image/') ? foto : null,
            origem: origensFotosRef.current[chaveLocal] || {
              path: `FastLeituras/${sanitizeName(leitura.nome)}/${fileName}`,
              directory: Directory.Cache,
            },
          });
          fotosPreparadas.set(chaveLocal, path);
        }
      }

      // -------------------------------------------------
      // PREPARA DADOS PARA LEITURAS_DETALHES
      // -------------------------------------------------
      etapaAtual = 'MONTAR_PAYLOAD';
      const filaAtual = lerFilaPersistida('fila_sync_auto');
      const leiturasDbIds = JSON.parse(armazenamentoOffline.getItem('leituras_db_ids') || '{}');

      const ano = leitura?.ano_referencia || new Date().getFullYear();
      const mes = leitura?.mes_referencia || (new Date().getMonth() + 1);
      const mesReferencia = leitura?.mesReferencia
        || (/^\d{4}-\d{2}$/.test(String(mes)) ? String(mes) : `${ano}-${String(mes).padStart(2, '0')}`);
      if (!periodoDoItem({ mes_referencia: mesReferencia })) throw new Error('Mês da leitura inválido.');
      const owner = exigirContaOffline();

      // -------------------------------------------------
      // PROCESSA CADA SERVIÇO
      // -------------------------------------------------
      const processarServico = async (apString, servicoAtual) => {
        const valorPersistido = obterLeituraAtualPersistida(leitura.id, apString, servicoAtual);

        const servicoKey = normalizarServicoLocal(servicoAtual);
        const valorState =
          leiturasValores[`${apString}_${servicoKey}`]
          ?? leiturasValores[apString]?.[servicoKey]
          ?? null;

        const dispensada = semMedidorNoServico(apString, servicoAtual);
        const valStr = dispensada ? 0 : (valorPersistido ?? valorState);

        if (valStr === null || valStr === undefined || valStr === '') {
          return;
        }

        const valNumerico = parseLeituraNumerica(valStr);

        if (valNumerico === null || Number.isNaN(valNumerico)) {
          return;
        }

        const srvUpper = servicoAtual.toUpperCase();
        const localFileName = `Apto${apString}_${srvUpper}.jpg`;

        const chaveLocal = gerarChaveLeituraLocal(leitura.id, apString, servicoAtual);
        const photoPathReal = fotosPreparadas.get(chaveLocal);

        if (!photoPathReal && !dispensada) {
          throw new Error(`Foto não confirmada para ${apString} (${srvUpper}).`);
        }

        // -----------------------
        // MONTAR CHAVE
        // -----------------------
        etapaAtual = 'MONTAR_CHAVE';
        if (!condId) throw new Error('condId ausente');
        if (!apString) throw new Error('unidade ausente');
        if (!srvUpper) throw new Error('servico ausente');
        if (!ano) throw new Error('ano_referencia ausente');
        if (!mes) throw new Error('mes_referencia ausente');
        // -----------------------
        // GERAR UUID
        // -----------------------
        etapaAtual = 'GERAR_UUID';
        if (typeof crypto === 'undefined' || typeof crypto.randomUUID !== 'function') {
          throw new Error('crypto.randomUUID indisponível neste ambiente');
        }
        const { key: chaveLeitura, id: dbIdExistente } = obterIdentificadorLeitura({
          leiturista_id: owner, condominio_id: condId, unidade_id: apString,
          servico: srvUpper, mes_referencia: mesReferencia,
        }, filaAtual, leiturasDbIds, () => crypto.randomUUID());

        if (leiturasDbIds[chaveLeitura] !== dbIdExistente) {
          leiturasDbIds[chaveLeitura] = dbIdExistente;
          armazenamentoOffline.setItem('leituras_db_ids', JSON.stringify(leiturasDbIds));
        }

        const payload = {
          db_id: dbIdExistente,
          condominio_id: condId,
          condominio_nome: leitura.nome,
          unidade_id: apString,
          servico: srvUpper,
          leitura_atual: valNumerico,
          leiturista_id: owner,
          mes_referencia: mesReferencia,
          data_leitura: new Date().toISOString(),
          sem_medidor: dispensada,
          fileName: dispensada ? null : localFileName,
          photoPath: dispensada ? null : photoPathReal,
          photoDirectory: 'DATA'
        };

        // -----------------------
        // ENFILEIRAR
        // -----------------------
        etapaAtual = 'ENFILEIRAR';

        const enfileirada = await salvarLeituraOffline(payload, null, dispensada ? null : localFileName);
        if (!enfileirada) throw new Error(`Não foi possível enfileirar ${apString} (${srvUpper}). A foto permanece no backup offline.`);
      };


      // Validação de segurança antes do loop
      if (!Array.isArray(listaDeUnidades)) {
        throw new Error('listaDeUnidades não foi inicializada como array');
      }
      if (listaDeUnidades.length === 0) {
        throw new Error('Nenhuma unidade disponível para montar o payload');
      }

      // Loop real por unidades
      for (const unidadeObj of listaDeUnidades) {
        const apString = String(unidadeObj.unidade).trim();
        for (const servicoAtivo of servicosParaExportar) {
          await processarServico(apString, servicoAtivo);
        }
      }

      const filaDepoisSync = JSON.parse(armazenamentoOffline.getItem('fila_sync_auto') || '[]').length;

      // -------------------------------------------------
      // VALIDAÇÃO MATEMÁTICA: Atual < Anterior
      // -------------------------------------------------
      etapaAtual = 'VALIDAR_ANTERIORES';
      const falhas = [];

      for (const unidadeObj of listaDeUnidades) {
        const apString = String(unidadeObj.unidade).trim();

        const validarServico = (srv) => {
           if (servico !== srv && servico !== 'todos') return;
           if (semMedidorNoServico(apString, srv)) return;
           const srvUpper = srv.toUpperCase();
           const servicoKey = normalizarServicoLocal(srv);
           const valAtualStr = leiturasValores[`${apString}_${servicoKey}`]
             ?? leiturasValores[apString]?.[srvUpper]
             ?? leiturasValores[apString]?.[servicoKey]
             ?? obterLeituraAtualPersistida(condId, apString, srv);

           if (valAtualStr === undefined || valAtualStr === null || String(valAtualStr).trim() === '') return;

           const valAtual = parseLeituraNum(valAtualStr);
           if (valAtual === null || isNaN(valAtual)) return;

           const valAnterior = obterLeituraAnterior(condId, apString, srvUpper);

           if (valAnterior !== null && !isNaN(valAnterior)) {
             const atFixed = Math.round(valAtual * 10000);
             const antFixed = Math.round(valAnterior * 10000);
             if (atFixed < antFixed) {
               falhas.push(`- ${apString} (${srvUpper}): Atual ${String(valAtual).replace('.', ',')} < Anterior ${String(valAnterior).replace('.', ',')}`);
             }
           }
        };

        servicosParaExportar.forEach(validarServico);
      }

      if (falhas.length > 0) {
        setLoading(false);
        await customAlert(
          `Não é possível exportar planilhas com medição atual menor que a anterior.\n\nVerifique as seguintes unidades:\n\n${falhas.join('\n')}`,
          'Leitura Regressiva Detectada'
        );
        return;
      }

      // -------------------------------------------------
      // EXPORTAR PARA WHATSAPP
      // -------------------------------------------------

      etapaAtual = 'EXPORTAR_WHATSAPP';
      const sucesso = await LeituraService.exportarParaWhatsApp(
        leitura,
        servico,
        listaCompleta,
        leiturasValores
      );

      if (sucesso) {
        // FINALIZADO COM SUCESSO
        etapaAtual = 'FINALIZACAO';
        exibirToastSucesso();

        // DIAGNÓSTICO: Verifica se o sync iniciou
        const syncDebugRAW = armazenamentoOffline.getItem('sync_debug');
        if (!syncDebugRAW) {
          await customAlert(`Fila: ${filaDepoisSync}\nItens foram enfileirados, mas sincronizarFilaEmBackground não foi disparado (localStorage vazio).`, 'SYNC NÃO INICIOU');
        } else {
          try {
            const syncDbg = JSON.parse(syncDebugRAW);
            if (!syncDbg.iniciou) {
              await customAlert(`Fila: ${filaDepoisSync}\nItens foram enfileirados, mas sincronizarFilaEmBackground não foi disparado (iniciou=false).`, 'SYNC NÃO INICIOU');
            }
          } catch(e) {}
        }
      }
    } catch (err) {
      const mensagem = err?.message || String(err) || 'Erro desconhecido';
      console.error(err);
      await customAlert(`Etapa: ${etapaAtual}\nErro: ${mensagem}`, 'ERRO SALVAR LEITURAS');
    } finally {
      setExportando(false);
    }
  };

  const handleLimparMes = async () => {
    setIsExportModalOpen(false);

    if (isProcessing) return;

    const isConfirmed = await customConfirmDestrutivo(
      'Finalizar este ciclo?\n\nAs leituras atuais serão usadas como leitura anterior do próximo ciclo e as fotos/leitura atual serão limpas da tela.',
      'Finalizar Ciclo',
      'Finalizar'
    );

    if (!isConfirmed) return;

    setIsProcessing(true);

    try {
      const resultado = await cicloMensalService.processar({
        condominio: leitura, mesAtual: getCurrentMonthKey(), manual: true,
      });
      setFotosCapturadas({});
      setConcluidosMemoria({});
      setLeiturasValores({});
      await customAlert(`${resultado.promovidas} leituras promovidas!\nCiclo finalizado. As fotos anteriores estão preservadas nos backups.`);
      onClose();
    } catch (err) {
      await customAlert('Erro inesperado ao finalizar condomínio: ' + err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  // 3. TRAVA DE SEGURANÇA (APÓS TODOS OS HOOKS)
  if (!isOpen || !leitura) return null;

  if (armazenamentoOffline.getItem(`ciclo_mensal_diario_${leitura.id}`)) {
    return <div className="foto-modal-overlay"><div className="foto-modal-container" role="alert">
      <p>O fechamento deste ciclo foi interrompido. As leituras e fotos estão preservadas. Retome o fechamento antes de editar.</p>
      <button type="button" disabled={isProcessing} onClick={handleLimparMes}>Tentar novamente</button>
      <button type="button" onClick={onClose}>Fechar</button>
    </div></div>;
  }

  const showAgua = servicosAtivos.includes('agua');
  const showGas = servicosAtivos.includes('gas');
  const showEnergia = servicosAtivos.includes('energia');
  const unidadeConsumo = tipoMedicaoAtivo === 'energia' ? 'kWh' : 'm³';

  return (
    <>
      {/* 1. Modal de seleção das unidades do condomínio */}
      {!customCameraOpen && (
        <div className="foto-modal-overlay" onClick={onClose}>
          <div className="foto-modal-container" onClick={(e) => e.stopPropagation()}>
            {leitura.cicloPendente && <div className="offline-banner offline" role="alert">
              O ciclo anterior aguarda conferência: {leitura.cicloPendente} Após corrigir, use “Limpar / Iniciar Próximo Mês” ou reabra o aplicativo.
            </div>}
            <header className="foto-modal-header">
              <div className="foto-modal-title">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <h3>{leitura.nome}</h3>
                  <button
                    type="button"
                    className="btn-settings-units"
                    onClick={dispararSeletorPlanilha}
                    title="Importar / Atualizar Planilha uCondo"
                    style={{ color: '#0284c7' }}
                  >
                    <FileSpreadsheet size={18} />
                  </button>
                  <button
                    type="button"
                    className="btn-settings-units"
                    onClick={() => setIsManageModalOpen(true)}
                    title="Configuração Manual de Unidades"
                  >
                    <Settings size={18} />
                  </button>
                  <div
                    onClick={(e) => { e.stopPropagation(); handleLimparMes(); }}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '8px', marginLeft: '8px', cursor: 'pointer' }}
                  >
                    <Trash2 size={26} color="#ef4444" />
                  </div>
                </div>
                <p>Selecione a unidade para fotografar</p>
              </div>
              <button type="button" className="btn-close-modal" onClick={onClose}>
                <X size={20} />
              </button>
            </header>

            {/* Input invisível para seleção nativa rápida de planilha */}
            <input
              type="file"
              ref={fileInputRef}
              accept=".xlsx,.xls,.csv"
              style={{ display: 'none' }}
              onChange={handleImportarPlanilhaRapida}
            />

            <div className="modal-selectors">
              <div className={`selectors-top-row ${showAgua && showGas && showEnergia ? 'selectors-top-row--three-services' : ''}`}>
                <div className="torre-filter-wrapper-select">
                  <select
                    className="select-torre-ap"
                    value={torreAtiva || ''}
                    onChange={(e) => setTorreAtiva(e.target.value)}
                  >
                    {torres.map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>

                <div className="medicao-toggle-group-expand">
                  {showAgua && (
                    <button
                      type="button"
                      className={`btn-medicao-toggle ${tipoMedicaoAtivo === 'agua' ? 'active-agua' : ''}`}
                      onClick={() => setTipoMedicaoAtivo('agua')}
                    >
                      ÁGUA
                    </button>
                  )}
                  {showGas && (
                    <button
                      type="button"
                      className={`btn-medicao-toggle ${tipoMedicaoAtivo === 'gas' ? 'active-gas' : ''}`}
                      onClick={() => setTipoMedicaoAtivo('gas')}
                    >
                      GÁS
                    </button>
                  )}
                  {showEnergia && (
                    <button
                      type="button"
                      className={`btn-medicao-toggle ${tipoMedicaoAtivo === 'energia' ? 'active-energia' : ''}`}
                      onClick={() => setTipoMedicaoAtivo('energia')}
                    >
                      ENERGIA
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="foto-modal-body">
              {unidadesCarregadas.length === 0 && (
                <div className="no-units-notice">
                  <p>Nenhuma unidade cadastrada para este condomínio.</p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%', maxWidth: '280px', margin: '0 auto' }}>
                    <button
                      type="button"
                      onClick={dispararSeletorPlanilha}
                      style={{
                        background: '#0284c7',
                        color: '#ffffff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px',
                        fontWeight: '600'
                      }}
                    >
                      <FileSpreadsheet size={18} />
                      Importar Planilha uCondo
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsManageModalOpen(true)}
                      style={{
                        background: '#f1f5f9',
                        color: '#334155',
                        border: '1px solid #cbd5e1',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px'
                      }}
                    >
                      <Settings size={16} />
                      Configurar Manualmente
                    </button>
                  </div>
                </div>
              )}
              <details>
                <summary>Unidades sem medidor ({tipoMedicaoAtivo.toUpperCase()})</summary>
                <p>Marque somente unidades que ficam sempre zeradas neste serviço. A configuração exige internet e dispensa leitura e foto.</p>
                {unidadesExibidas.map(unidade => <label key={unidade} style={{ display: 'block', padding: 6 }}>
                  <input type="checkbox" checked={semMedidorNoServico(unidade, tipoMedicaoAtivo)}
                    disabled={configurandoMedidor}
                    onChange={e => configurarMedidor(unidade, tipoMedicaoAtivo, e.target.checked)} />
                  {unidade}: sem medidor
                </label>)}
              </details>
              <div className="apartamentos-grid">
                {[...unidadesExibidas]
                  .sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }))
                  .map((apto) => {
                  const status = fotosCapturadas[apto] || {};
                  const thumbnail = semMedidorNoServico(apto, tipoMedicaoAtivo) ? null : status[tipoMedicaoAtivo];
                  const concluido = semMedidorNoServico(apto, tipoMedicaoAtivo) || Boolean(concluidosMemoria[apto]?.[tipoMedicaoAtivo]);

                  return (
                    <UnidadeCard
                      key={apto}
                      apto={apto}
                      concluido={concluido}
                      thumbnail={thumbnail}
                      leituraAnterior={todasLeiturasAnteriores[apto] ?? null}
                      onClick={handleUnitClick}
                      onLongPress={async (aptoAlvo) => {
                        const isConfirmed = await customConfirmDestrutivo(
                          'Deseja realmente excluir esta foto?',
                          'Excluir Foto'
                        );
                        if (isConfirmed) {
                          handleExcluirFoto(aptoAlvo, true);
                        }
                      }}
                    />
                  );
                })}
              </div>
            </div>

            <footer className="foto-modal-footer">
              <button type="button" className="btn-enviar-ucondo" onClick={handleEnviarUcondo}
                disabled={unidadesConcluidasCount === 0 || isProcessing}>
                <Upload size={18} /> Enviar para o uCondo
              </button>
              {leitura.lancaAdiantadoUcondo && (
                <p className="aviso-mes-ucondo">
                  Lança adiantado: estas leituras entram no uCondo em {rotuloMes(mesLancamentoUcondo(leitura?.mesReferencia || getCurrentMonthKey(), true))}.
                </p>
              )}
              {avisoEnvioUcondo?.condominioId === leitura.id && <p role="status">{avisoEnvioUcondo.mensagem}</p>}
              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  type="button"
                  className="btn-exportar-csv"
                  onClick={handleExportar}
                  disabled={exportando || unidadesConcluidasCount === 0}
                >
                  <Upload size={18} />
                  {exportando ? 'Processando...' : `Salvar Leituras (${unidadesConcluidasCount}/${unidadesExibidas.length})`}
                </button>
                <button type="button" className="btn-cancelar-foto" onClick={onClose}>
                  Fechar
                </button>
              </div>
            </footer>
          </div>
        </div>
      )}

      {/* 2. Modal de Gerenciamento de Unidades */}
      <ModalGerenciarUnidades
        isOpen={isManageModalOpen}
        onClose={() => setIsManageModalOpen(false)}
        condominioId={leitura.id || leitura.condominio_id}
        condominioNome={leitura.nome}
        unidadesAtuais={unidadesCarregadas}
        onUnidadesAtualizadas={(novas) => setUnidadesAtualizadas(novas)}
      />

      {/* 3. Modal de Revisão da Foto e Lançamento de Leitura */}
      <PreviewFotoModal
        key={`preview-${activeApto}-${tipoMedicaoAtivo}`}
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
        imageUri={fotosCapturadas[activeApto]?.[tipoMedicaoAtivo] || ''}
        unitInfo={`${activeApto} - ${tipoMedicaoAtivo.toUpperCase()}`}
        unidadeConsumo={unidadeConsumo}
        onRetake={handleRetakeFoto}
        onSaveReading={handleSaveReading}
        initialValue={formatarLeituraLocal(obterLeituraAtualLocal(leiturasValores, activeApto, tipoMedicaoAtivo))}
        leituraAnterior={todasLeiturasAnteriores[activeApto] ?? null}
      />

      {/* 4. Feedback Toast */}
      {mensagemSucesso && (
        <div className="toast-success-top" role="status">
          <CheckCircle size={18} />
          <span>{mensagemSucesso}</span>
        </div>
      )}

      {/* 5. Câmera customizada in-app (Totalmente independente da árvore do modal) */}
      {customCameraOpen && (
        <CustomCamera
          unidadeConsumo={unidadeConsumo}
          onSaveReading={handleCaptureAndSave}
          onClose={() => setCustomCameraOpen(false)}
          initialValue={formatarLeituraLocal(obterLeituraAtualLocal(leiturasValores, activeApto, tipoMedicaoAtivo))}
          leituraAnterior={todasLeiturasAnteriores[activeApto] ?? null}
        />
      )}

      {/* 6. Modal Customizado de Opções de Exportação */}
      {isExportModalOpen && (
        <div className="export-modal-overlay" onClick={() => setIsExportModalOpen(false)}>
          <div className="export-modal-container" onClick={e => e.stopPropagation()}>
            <div className="export-modal-header">
              <h3>Opções de Exportação</h3>
              <button className="export-modal-close" onClick={() => setIsExportModalOpen(false)}>
                <X size={20} />
              </button>
            </div>
            <div className="export-modal-body">
              <p>Escolha o formato que deseja exportar:</p>
              <div className="export-modal-actions" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <button
                  className="btn-export-primary"
                  onClick={() => executeExport('agua')}
                  disabled={!showAgua}
                  aria-disabled={!showAgua}
                >
                  Enviar Apenas Água
                </button>
                <button
                  className="btn-export-primary"
                  onClick={() => executeExport('gas')}
                  disabled={!showGas}
                  aria-disabled={!showGas}
                >
                  Enviar Apenas Gás
                </button>
                <button
                  className="btn-export-primary"
                  onClick={() => executeExport('energia')}
                  disabled={!showEnergia}
                  aria-disabled={!showEnergia}
                >
                  Enviar Apenas Energia
                </button>
                <button
                  className="btn-export-secondary"
                  style={{ backgroundColor: '#0284c7', color: 'white', borderColor: '#0284c7' }}
                  onClick={() => executeExport('todos')}
                >
                  Enviar Todos (Consolidado)
                </button>

                <div style={{ height: '1px', backgroundColor: '#e2e8f0', margin: '6px 0' }}></div>

                <button
                  className="btn-export-secondary"
                  style={{ backgroundColor: '#ef4444', color: 'white', borderColor: '#ef4444' }}
                  onClick={handleLimparMes}
                >
                  Limpar / Iniciar Próximo Mês
                </button>

                <button
                  className="btn-export-cancel"
                  onClick={() => setIsExportModalOpen(false)}
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      </>
  );
};

export default LeituraFotoModal;
