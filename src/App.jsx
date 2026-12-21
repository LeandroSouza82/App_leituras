import { customAlert } from './components/CustomPrompt/CustomPrompt';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Building2, FolderSync } from 'lucide-react';
import Equipes from './components/Equipes/Equipes';
import { chamarEquipe } from './services/equipeConviteService';
import { buscarCondominios } from './services/condominioService';
import './index.css';
import Header from './components/Header/Header';
import LeituraForm from './components/LeituraForm/LeituraForm';
import LeituraList from './components/LeituraList/LeituraList';
import BottomNavbar from './components/BottomNavbar/BottomNavbar';
import SplashScreen from './components/SplashScreen/SplashScreen';
import AReceberModal from './components/AReceberModal/AReceberModal';
import { useLeituras } from './hooks/useLeituras';
import { useLembretesLeituras } from './hooks/useLembretesLeituras';
import { NotificationService } from './services/notificationService';
import ModalAviso from './components/ModalAviso/ModalAviso';
import ListaCondominiosModal from './components/ListaCondominiosModal/ListaCondominiosModal';
import ProgressoModal from './components/ProgressoModal/ProgressoModal';
import { atualizarBadgeIcone } from './utils/appBadge';
import Toast, { useToast } from './components/Toast/Toast';
import Perfil from './pages/Perfil/Perfil';
import Login from './components/Login';
import AceitarConvite from './components/Equipes/AceitarConvite';
import { marcarConviteEncerrado, ouvirConvitesAndroid } from './services/conviteEquipe';
import { guardarConvitePendente, lerConvitePendente, limparConvitePendente } from './services/convitePendente';
import OnboardingApresentacao from './components/OnboardingApresentacao/OnboardingApresentacao';
import LegalConsentGate from './components/LegalConsentGate/LegalConsentGate';
import NotificationPermissionGate from './components/NotificationPermissionGate/NotificationPermissionGate';
import { supabase } from './services/supabase';
import { hasLegalTermsAcceptance } from './services/legalConsentService';
import { useOfflineSync } from './hooks/useOfflineSync';
import { ShareIntentService } from './services/shareIntentService';
import { UCondoImportService } from './services/ucondoImportService';
import AutoSyncIndicator from './components/AutoSyncIndicator/AutoSyncIndicator';
import TransferenciasUcondo from './components/TransferenciasUcondo/TransferenciasUcondo';
import { iniciarObservadorRede } from './services/syncService';
import BackupFotosMenu from './components/BackupFotosMenu/BackupFotosMenu';
import CapacidadeServidorModal from './components/CapacidadeServidor/CapacidadeServidorModal';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { logoutGoogleNativo } from './services/googleAuthService';
import { LocalNotifications } from '@capacitor/local-notifications';
import { restaurarDadosParaUsoOffline } from './services/restauracaoOfflineService';
import { executarLimpezaAutomatica } from './services/limpezaFotosService.js';
import { prepararContaOffline, encerrarContaOffline } from './services/offlineQueueStorage';

const MainApp = ({ userId, onLogout, pendingNotificationAction, onNotificationActionHandled, abrirLeituras }) => {
  const [abaAtiva, setAbaAtiva] = useState(abrirLeituras ? 'leituras' : 'dashboard');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalCondominiosAberto, setModalCondominiosAberto] = useState(false);
  const [showProgressoModal, setShowProgressoModal] = useState(false);
  const [showAReceberModal, setShowAReceberModal] = useState(false);
  const [showBackupFotosModal, setShowBackupFotosModal] = useState(false);
  const [showEquipe, setShowEquipe] = useState(false);
  const [showCapacidade, setShowCapacidade] = useState(false);
  const [administradorEquipeId, setAdministradorEquipeId] = useState(null);
  const [focarAtrasadoAuto, setFocarAtrasadoAuto] = useState(false);
  const [focoLeituraTipo, setFocoLeituraTipo] = useState('atrasadas');
  const [focoEspecifico, setFocoEspecifico] = useState(null);
  const [restauracaoOffline, setRestauracaoOffline] = useState({
    ativa: false,
    atual: 0,
    total: 0,
  });
  const restauracaoUsuarioRef = useRef(null);
  const { toast, showToast, dismissToast } = useToast();
  const {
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
    preparandoCiclos,
  } = useLeituras(showToast);
  const { isOnline, pendentesCount, revisaoOffline, salvarLeituraOffline } = useOfflineSync();
  const totalPendentes = useMemo(
    () => leiturasHoje.length + leiturasAmanha.length + leiturasAtrasadas.length,
    [leiturasHoje, leiturasAmanha, leiturasAtrasadas]
  );
  useLembretesLeituras(leituras);

  useEffect(() => {
    let ativo = true;
    const verificarAdministrador = () => {
      chamarEquipe('equipe_meu_papel')
        .then(podeAdministrar => { if (ativo) setAdministradorEquipeId(podeAdministrar === true ? userId : null); })
        .catch(() => { if (ativo) setAdministradorEquipeId(null); });
    };

    verificarAdministrador();
    document.addEventListener('visibilitychange', verificarAdministrador);
    return () => {
      ativo = false;
      document.removeEventListener('visibilitychange', verificarAdministrador);
    };
  }, [userId]);

  const podeAdministrarEquipe = administradorEquipeId === userId;

  const handleAdicionarLeitura = async (dados) => {
    if (dados.conviteEquipe) {
      if (!isOnline) {
        showToast('Conecte-se para validar o acesso à equipe e concluir este cadastro.', 'warning');
        return false;
      }
      if (!await adicionarLeitura(dados)) return false;
      setAbaAtiva('leituras');
      return true;
    }
    if (!isOnline) {
      const salvo = salvarLeituraOffline({
        ...dados,
        completo: false,
        origem: 'offline',
      });

      if (salvo) {
        showToast('Leitura salva localmente. Ela será sincronizada quando a conexão voltar.', 'success');
      } else {
        showToast('Não foi possível guardar a leitura localmente. Tente novamente.', 'error');
        return false;
      }

      setAbaAtiva('leituras');
      return true;
    }

    const leituraSalva = await adicionarLeitura(dados);
    if (!leituraSalva) {
      const salvo = salvarLeituraOffline({
        ...dados,
        completo: false,
        origem: 'offline',
      });

      if (salvo) {
        showToast('O envio falhou, mas a leitura foi salva localmente e será sincronizada depois.', 'warning');
      } else {
        showToast('Não foi possível guardar o cadastro. Os campos foram mantidos para tentar novamente.', 'error');
        return false;
      }
    }

    setAbaAtiva('leituras');
    return true;
  };

  const handleImportSuccess = (quantidade, mensagem) => {
    showToast(mensagem || `${quantidade} condomínios importados com sucesso!`, 'success');
    setAbaAtiva('leituras');
  };

  useEffect(() => {
    // Inicializa o observador de conectividade para sincronização automática
    iniciarObservadorRede();

    // Inicializa o serviço de recebimento de planilhas via Share Intent (WhatsApp, Arquivos, etc.)
    ShareIntentService.init(async (fileData) => {
      try {
        showToast(`Planilha recebida via compartilhamento! Processando...`, 'info');

        // fileData.data já contém o ArrayBuffer ou Base64 correto!
        if (fileData?.data) {
          let condominiosExistentes = [];
          if (supabase) {
            try {
              condominiosExistentes = await buscarCondominios();
            } catch (_) {}
          }

          const resultado = await UCondoImportService.processarPlanilhaCadastro(
            fileData.name,
            fileData.data,
            condominiosExistentes
          );

          if (resultado?.cancelado) {
            showToast('Importação da planilha compartilhada cancelada.', 'info');
            return;
          }

          if (resultado?.tipo === 'atualizado') {
            let mensagem = resultado.servico
              ? `Planilha de ${resultado.servico} importada para "${resultado.condominio.nome}"!`
              : `Unidades do condomínio "${resultado.condominio.nome}" atualizadas!`;
            if (resultado.totalZeradas) {
              mensagem = `Leitura anterior de gás definida como 0,0000 em ${resultado.totalZeradas} unidades de "${resultado.condominio.nome}".`;
            }
            await customAlert(`✅ ${mensagem}`);
            showToast(mensagem, 'success');
            await recarregarCondominios();
            setAbaAtiva('leituras');
          } else if (resultado?.tipo === 'criado') {
            await customAlert(`✅ Condomínio "${resultado.condominio.nome}" e ${resultado.totalUnidades} unidades criados com sucesso!`);
            showToast(`Condomínio "${resultado.condominio.nome}" importado com sucesso!`, 'success');
            await recarregarCondominios();
            setAbaAtiva('leituras');
          }
        }
      } catch (err) {
        await customAlert('Erro ao importar planilha compartilhada: ' + (err?.message || ''));
        showToast('Erro ao importar planilha: ' + (err?.message || ''), 'error');
      }
    }).catch((error) => {
      console.warn('[App] Falha ao iniciar recebimento de planilhas:', error);
    });

    return () => {
      ShareIntentService.stop().catch((error) => {
        console.warn('[App] Falha ao remover listener de planilhas:', error);
      });
    };
  }, []);

  useEffect(() => {
    if (!isOnline || !userId || restauracaoUsuarioRef.current === userId) return;

    let ativo = true;
    let concluida = false;
    restauracaoUsuarioRef.current = userId;
    setRestauracaoOffline({ ativa: true, atual: 0, total: 0 });

    restaurarDadosParaUsoOffline({
      userId,
      onProgress: ({ atual, total }) => {
        if (ativo) setRestauracaoOffline({ ativa: true, atual, total });
      },
    })
      .then((resultado) => {
        if (!ativo) return;

        setRestauracaoOffline((estado) => ({ ...estado, ativa: false }));

        if (resultado.status !== 'concluido') {
          restauracaoUsuarioRef.current = null;
          return;
        }

        concluida = true;
        recarregarCondominios();

        if (resultado.semDados > 0) {
          showToast(
            `${resultado.semDados} condomínio${resultado.semDados > 1 ? 's não possuem' : ' não possui'} unidades salvas na nuvem.`,
            'error'
          );
          return;
        }

        if (resultado.restaurados > 0) {
          showToast(
            `${resultado.restaurados} condomínio${resultado.restaurados > 1 ? 's' : ''} pronto${resultado.restaurados > 1 ? 's' : ''} para uso offline.`,
            'success'
          );
        }
      })
      .catch((error) => {
        if (!ativo) return;
        concluida = true;
        restauracaoUsuarioRef.current = null;
        setRestauracaoOffline((estado) => ({ ...estado, ativa: false }));
        console.warn('[App] Falha ao preparar dados para uso offline:', error);
        showToast('Não foi possível preparar todos os dados offline. Tente novamente com internet.', 'error');
      });

    return () => {
      ativo = false;
      if (!concluida && restauracaoUsuarioRef.current === userId) {
        restauracaoUsuarioRef.current = null;
      }
    };
  }, [isOnline, showToast, userId]);

  // Limpeza de fotos antigas já confirmadas na nuvem (no máximo 1x/24h, só online).
  useEffect(() => {
    if (!isOnline || !userId) return;
    const timer = setTimeout(() => { executarLimpezaAutomatica(); }, 60000);
    return () => clearTimeout(timer);
  }, [isOnline, userId]);

  useEffect(() => {
    const temPendencias = totalPendentes > 0;
    atualizarBadgeIcone(temPendencias ? totalPendentes : 0);
  }, [totalPendentes]);

  useEffect(() => {
    const chave = sessionStorage.getItem('leituras-alerta-aberto');
    if (!chave && totalPendentes > 0) {
      setIsModalOpen(true);
    }
  }, [totalPendentes]);

  const handleOpenAlerts = () => {
    setIsModalOpen(true);
    sessionStorage.setItem('leituras-alerta-aberto', 'true');
  };

  const handleCloseAlerts = () => {
    setIsModalOpen(false);
    sessionStorage.setItem('leituras-alerta-aberto', 'true');
  };

  const handleNavegarParaAtrasados = (tipo = 'atrasadas') => {
    setAbaAtiva('leituras');
    setFocoEspecifico(null);
    setFocoLeituraTipo(tipo);
    setFocarAtrasadoAuto(true);
  };

  useEffect(() => {
    if (!pendingNotificationAction || leituras.length === 0) return;
    setAbaAtiva('leituras');
    if (pendingNotificationAction.id) {
      setFocoEspecifico({
        id: pendingNotificationAction.id,
        tipo: pendingNotificationAction.focusType,
      });
    } else {
      setFocoEspecifico(null);
      setFocoLeituraTipo(pendingNotificationAction.focusType || 'atrasadas');
    }
    setFocarAtrasadoAuto(true);
    onNotificationActionHandled?.();
  }, [pendingNotificationAction, leituras.length, onNotificationActionHandled]);

  if (preparandoCiclos) {
    return <div className="app-shell" role="status" aria-live="polite">
      <p>Preparando as leituras do mês e preservando o ciclo anterior…</p>
    </div>;
  }

  return (
    <>
      <div className="app-shell app-has-navigation">
        {!isOnline && (
          <div className={`offline-banner offline`}>
            Offline - Sincronização pendente para o banco de dados
            {pendentesCount > 0 && <span> · {pendentesCount} pendente{pendentesCount > 1 ? 's' : ''}</span>}
          </div>
        )}
        {revisaoOffline && (
          <div className="offline-banner offline" role="alert">
            Há pendências que precisam de conferência. Os dados foram preservados no aparelho e aguardam recuperação antes do envio.
          </div>
        )}
        {isOnline && restauracaoOffline.ativa && (
          <div className="offline-banner online" role="status" aria-live="polite">
            Preparando dados para uso offline
            {restauracaoOffline.total > 0 && (
              <span> · {restauracaoOffline.atual}/{restauracaoOffline.total} condomínios</span>
            )}
          </div>
        )}

        {abaAtiva === 'dashboard' && (
          <div className="dashboard-shell">
            <Header
              mesAnoFormatado={mesAnoFormatado}
              totalCondominios={leituras.length}
              totalConcluidos={totalConcluidos}
              percentualConcluido={percentualConcluido}
              totalValor={totalValor}
              totalFaturado={totalFaturado}
              leituras={leituras}
              totalPendentes={totalPendentes}
              onOpenAlerts={handleOpenAlerts}
              onOpenProgressoModal={() => setShowProgressoModal(true)}
              onOpenFaturamento={() => setShowAReceberModal(true)}
              onLogout={onLogout}
              onNavigate={setAbaAtiva}
              onOpenEquipe={podeAdministrarEquipe ? () => setShowEquipe(true) : null}
              onOpenCapacidade={podeAdministrarEquipe ? () => setShowCapacidade(true) : null}
            />
            <div className="dashboard-body">
              <p className="dashboard-section-label">Ações</p>

              <div className="dashboard-acoes">
                <button
                  type="button"
                  className="dashboard-acao-btn"
                  onClick={() => setModalCondominiosAberto(true)}
                >
                  <div className="dashboard-acao-icon dashboard-acao-icon--blue">
                    <Building2 size={20} />
                  </div>
                  <div className="dashboard-acao-info">
                    <span className="dashboard-acao-label">Informações do condomínio</span>
                    <span className="dashboard-acao-desc">Consulte dados, unidades e configurações.</span>
                  </div>
                  <span className="dashboard-acao-chevron">›</span>
                </button>

                <button
                  type="button"
                  className="dashboard-acao-btn"
                  onClick={() => setShowBackupFotosModal(true)}
                >
                  <div className="dashboard-acao-icon dashboard-acao-icon--purple">
                    <FolderSync size={20} />
                  </div>
                  <div className="dashboard-acao-info">
                    <span className="dashboard-acao-label">Gerenciar fotos e backups</span>
                    <span className="dashboard-acao-desc">Organize, sincronize e recupere suas fotos.</span>
                  </div>
                  <span className="dashboard-acao-chevron">›</span>
                </button>

              </div>
            </div>
          </div>
        )}


        {abaAtiva === 'leituras' && (
          <div className="app-content">
            <LeituraList
              leituras={leituras}
              leiturasHoje={leiturasHoje}
              leiturasAmanha={leiturasAmanha}
              leiturasAtrasadas={leiturasAtrasadas}
              onToggle={toggleCompleto}
              onDelete={deletarLeitura}
              onEdit={editarLeitura}
              focarAtrasadoAuto={focarAtrasadoAuto}
              focoLeituraTipo={focoLeituraTipo}
              focoEspecifico={focoEspecifico}
              onResetFocoEspecifico={() => setFocoEspecifico(null)}
              onResetFocarAtrasadoAuto={() => setFocarAtrasadoAuto(false)}
            />
          </div>
        )}

        {abaAtiva === 'cadastrar' && (
          <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', backgroundColor: '#eff6ff' }}>
            <LeituraForm
              adicionarLeitura={handleAdicionarLeitura}
              onImportSuccess={handleImportSuccess}
              onRecarregarCondominios={recarregarCondominios}
            />
          </div>
        )}

        {abaAtiva === 'perfil' && (
          <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', backgroundColor: '#eff6ff' }}>
            <Perfil
              onShowToast={showToast}
              onNavigate={setAbaAtiva}
              onLogout={onLogout}
            />
          </div>
        )}

        <ModalAviso
          isOpen={isModalOpen}
          onClose={handleCloseAlerts}
          leiturasHoje={leiturasHoje}
          leiturasAmanha={leiturasAmanha}
          leiturasAtrasadas={leiturasAtrasadas}
          onNavigateToLeituras={handleNavegarParaAtrasados}
        />

        <ListaCondominiosModal
          isOpen={modalCondominiosAberto}
          onClose={() => setModalCondominiosAberto(false)}
          leituras={leituras}
        />

        <ProgressoModal
          isOpen={showProgressoModal}
          onClose={() => setShowProgressoModal(false)}
          leituras={leituras}
        />

        <AReceberModal
          isOpen={showAReceberModal}
          onClose={() => setShowAReceberModal(false)}
          leituras={leituras}
          totalValor={totalValor}
          mesAnoFormatado={mesAnoFormatado}
        />

        <BottomNavbar activeTab={abaAtiva} onChange={setAbaAtiva} />
      </div>
      <AutoSyncIndicator />
      <TransferenciasUcondo key={userId} userId={userId} />
      <Toast {...toast} onClose={dismissToast} />
      {showEquipe && podeAdministrarEquipe && (
        <Equipes userId={userId} onClose={() => setShowEquipe(false)} />
      )}
      {podeAdministrarEquipe && (
        <CapacidadeServidorModal isOpen={showCapacidade} onClose={() => setShowCapacidade(false)} />
      )}
      <BackupFotosMenu 
        isOpen={showBackupFotosModal} 
        onClose={() => setShowBackupFotosModal(false)}
        userId={userId}
        condominiosProprios={leituras.filter(condominio => condominio.administradorId === userId).map(condominio => condominio.id)}
      />
    </>
  );
};


async function limparNotificacoesDaConta() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await NotificationService.cancelAll();
    await LocalNotifications.removeAllDeliveredNotifications();
  } catch (error) {
    console.warn('Erro ao limpar notificações locais:', error);
  }
}

const App = () => {
  // Pode ter sido guardado na inicialização (main.jsx), antes da atualização obrigatória.
  const [convite, setConvite] = useState(() => lerConvitePendente());
  const [abrirLeituras, setAbrirLeituras] = useState(false);
  const [session, setSession] = useState(null);
  const [erroContaOffline, setErroContaOffline] = useState(null);
  const [showSplash, setShowSplash] = useState(true);
  const [retornoConfirmacao, setRetornoConfirmacao] = useState(0);
  const [legalConsentStatus, setLegalConsentStatus] = useState({
    userId: null,
    accepted: false,
    checked: false,
  });
  const [notificationPermissionStatus, setNotificationPermissionStatus] = useState({
    userId: null,
    checked: false,
    granted: false,
    notificationGranted: false,
    exactAlarmGranted: false,
    canRequest: true,
    status: 'prompt',
    exactAlarmStatus: 'denied',
  });
  const [pendingNotificationAction, setPendingNotificationAction] = useState(null);
  const contaDaPagina = useRef(null);
  const recarregandoConta = useRef(false);

  const handleSplashFinish = useCallback(() => {
    setShowSplash(false);
  }, []);

  const handleLoginSuccess = useCallback((nextSession) => {
    if (recarregandoConta.current) return;
    const userId = nextSession?.user?.id;
    if (userId && contaDaPagina.current && contaDaPagina.current !== userId) {
      // A nova sessão já foi salva pelo SDK. Uma página nova impede que
      // callbacks, fotos e estados React da conta anterior sejam reaproveitados.
      recarregandoConta.current = true;
      encerrarContaOffline();
      setSession(null);
      void limparNotificacoesDaConta().finally(() => window.location.reload());
      return;
    }
    try {
      if (userId) {
        prepararContaOffline(userId);
        contaDaPagina.current = userId;
      } else {
        encerrarContaOffline();
      }
      setErroContaOffline(null);
      setSession(nextSession);
    } catch (error) {
      setSession(null);
      setErroContaOffline(error.message);
    }
  }, []);

  const revalidarPermissaoNotificacao = useCallback(async () => {
    const res = await NotificationService.checkPermissionStatus();
    setNotificationPermissionStatus({
      userId: session?.user?.id || null,
      checked: true,
      granted: res.granted,
      notificationGranted: res.notificationGranted,
      exactAlarmGranted: res.exactAlarmGranted,
      canRequest: res.canRequest,
      status: res.status,
      exactAlarmStatus: res.exactAlarmStatus,
    });
    return res;
  }, [session?.user?.id]);

  useEffect(() => {
    const userId = session?.user?.id || null;

    if (!userId) {
      setLegalConsentStatus({
        userId: null,
        accepted: false,
        checked: false,
      });
      setNotificationPermissionStatus({
        userId: null,
        checked: false,
        granted: false,
        notificationGranted: false,
        exactAlarmGranted: false,
        canRequest: true,
        status: 'prompt',
        exactAlarmStatus: 'denied',
      });
      return;
    }

    setLegalConsentStatus({
      userId,
      accepted: hasLegalTermsAcceptance(session),
      checked: true,
    });
  }, [session]);

  useEffect(() => {
    if (legalConsentStatus.accepted && session?.user?.id) {
      revalidarPermissaoNotificacao();
    }
  }, [legalConsentStatus.accepted, session?.user?.id, revalidarPermissaoNotificacao]);

  useEffect(() => {
    if (!legalConsentStatus.accepted) return;

    let active = true;
    const appStatePromise = CapacitorApp.addListener('appStateChange', (state) => {
      if (active && state.isActive) {
        revalidarPermissaoNotificacao();
      }
    });

    return () => {
      active = false;
      appStatePromise.then((handle) => handle?.remove?.());
    };
  }, [legalConsentStatus.accepted, revalidarPermissaoNotificacao]);

  const handleLegalConsentAccepted = useCallback(() => {
    setLegalConsentStatus({
      userId: session?.user?.id || null,
      accepted: true,
      checked: true,
    });
  }, [session?.user?.id]);

  useEffect(() => {
    let active = true;
    let listenerHandle = null;

    NotificationService.addActionListener((extra) => {
      if (!active) return;
      if (extra?.id || extra?.focusType) {
        setPendingNotificationAction({
          id: extra.id || null,
          focusType: extra.focusType || 'atrasadas',
        });
      }
    }).then((handle) => {
      if (!active) {
        handle?.remove?.();
      } else {
        listenerHandle = handle;
      }
    }).catch((error) => {
      console.warn('Não foi possível registrar o toque das notificações:', error);
    });

    return () => {
      active = false;
      listenerHandle?.remove?.();
    };
  }, []);

  const handleLogout = useCallback(async (opcoes) => {
    // Interrompe novos envios antes de revogar a sessão. Filas/fotos não são cache descartável.
    encerrarContaOffline();
    if (Capacitor.isNativePlatform()) {
      try {
        await logoutGoogleNativo();
      } catch (err) {
        console.warn('Erro ao deslogar Google Nativo:', err);
      }

      await limparNotificacoesDaConta();
    }

    if (supabase) {
      const { error } = await supabase.auth.signOut(opcoes?.trocarConta ? { scope: 'local' } : undefined);
      if (error) {
        if (session?.user?.id) prepararContaOffline(session.user.id);
        return false;
      }
    }

    sessionStorage.clear();
    setErroContaOffline(null);
    setSession(null);
    setAbrirLeituras(false);
    setPendingNotificationAction(null);
    setNotificationPermissionStatus({
      userId: null,
      checked: false,
      granted: false,
      canRequest: true,
      status: 'prompt',
    });
    setShowSplash(true);
    return true;
  }, [session?.user?.id]);

  const receberConvite = useCallback((token, origem = 'link') => {
    if (guardarConvitePendente(token, origem)) setConvite(token);
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    // O Android repete o link de abertura ao restaurar o app; guardarConvitePendente ignora
    // convite já fechado neste aparelho.
    return ouvirConvitesAndroid(CapacitorApp, receberConvite, url => {
      if (url?.startsWith('com.fastleituras.app://')) {
        setRetornoConfirmacao(Date.now());
      }
    });
  }, [receberConvite]);

  useEffect(() => {
    if (!supabase) return;
    let isMounted = true;
    let authEventOccurred = false;

    const loadSession = async () => {
      try {
        const { data: { session: currentSession } = {}, error } = await supabase.auth.getSession();

        if (error) {
          throw error;
        }

        if (isMounted && !authEventOccurred) {
          handleLoginSuccess(currentSession ?? null);
        }
      } catch (err) {
        if (authEventOccurred) return;
        const mensagem = String(err?.message || '');
        const offlineByNetwork = mensagem.includes('Failed to fetch')
          || mensagem.includes('fetch')
          || mensagem.includes('network')
          || !navigator.onLine;

        if (offlineByNetwork) {
          if (isMounted) {
            setSession((previousSession) => previousSession ?? null);
          }
          return;
        }

        if (isMounted) {
          setSession(null);
          encerrarContaOffline();
        }
      }
    };

    loadSession();

    const { data: { subscription } = {} } = supabase.auth.onAuthStateChange((event, nextSession) => {
      authEventOccurred = true;
      if (isMounted) {
        if (nextSession) {
          handleLoginSuccess(nextSession);
        } else if (event === 'SIGNED_OUT') {
          // Apenas zera a sessão se o logout foi disparado de forma explícita pelo usuário
          setSession(null);
          encerrarContaOffline();
        } else if (!navigator.onLine) {
          // Mantém a sessão local em caso de oscilação ou reconexão de rede
        }
      }
    });

    return () => {
      isMounted = false;
      if (subscription) {
        subscription.unsubscribe();
      }
    };
  }, [handleLoginSuccess]);

  if (showSplash) {
    return <SplashScreen onFinish={handleSplashFinish} />;
  }

  if (erroContaOffline) {
    return (
      <div className="legal-consent-loading" role="alert">
        <p>{erroContaOffline}</p>
        <button type="button" onClick={handleLogout}>Voltar ao login</button>
      </div>
    );
  }

  if (!session) {
    return (
      <OnboardingApresentacao>
        <Login
          onLoginSuccess={handleLoginSuccess}
          retornoConfirmacao={retornoConfirmacao}
          conviteEquipe={Boolean(convite)}
          onConviteInformado={receberConvite}
        />
      </OnboardingApresentacao>
    );
  }

  if (!legalConsentStatus.checked || legalConsentStatus.userId !== session.user.id) {
    return (
      <div className="legal-consent-loading" role="status">
        Verificando os termos de uso...
      </div>
    );
  }

  if (!legalConsentStatus.accepted) {
    return (
      <LegalConsentGate
        session={session}
        onAccepted={handleLegalConsentAccepted}
        onReject={handleLogout}
      />
    );
  }

  if (!notificationPermissionStatus.checked || notificationPermissionStatus.userId !== session.user.id) {
    return (
      <div className="legal-consent-loading" role="status">
        Verificando permissões de notificações...
      </div>
    );
  }

  if (!notificationPermissionStatus.granted) {
    return (
      <NotificationPermissionGate
        permissionStatus={notificationPermissionStatus}
        onPermissionUpdated={(res) => {
          setNotificationPermissionStatus({
            userId: session.user.id,
            checked: true,
            granted: res.granted,
            notificationGranted: res.notificationGranted,
            exactAlarmGranted: res.exactAlarmGranted,
            canRequest: res.canRequest,
            status: res.status,
            exactAlarmStatus: res.exactAlarmStatus,
          });
        }}
        onPermissionGranted={revalidarPermissaoNotificacao}
        onLogout={handleLogout}
      />
    );
  }

  if (convite) {
    return (
      <AceitarConvite
        key={convite}
        token={convite}
        email={session.user.email}
        contaGoogle={session.user.identities?.some(identidade => identidade.provider === 'google')
          || session.user.app_metadata?.providers?.includes('google') === true}
        onLogout={() => handleLogout({ trocarConta: true })}
        onClose={(aceito) => {
          if (lerConvitePendente() !== convite) return;
          if (aceito) setAbrirLeituras(true);
          marcarConviteEncerrado(convite);
          limparConvitePendente(convite);
          setConvite(null);
        }}
      />
    );
  }

  return (
    <MainApp
      key={session.user.id}
      userId={session.user.id}
      abrirLeituras={abrirLeituras}
      onLogout={handleLogout}
      pendingNotificationAction={pendingNotificationAction}
      onNotificationActionHandled={() => setPendingNotificationAction(null)}
    />
  );
};

export default App;
