import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary/ErrorBoundary';
import VerificadorVersao from './components/AtualizacaoApp/VerificadorVersao';
import './index.css';
import './semZoom.css';
import { defineCustomElements } from '@ionic/pwa-elements/loader';
import { initGoogleAuth } from './services/googleAuthService';
import { inicializarSentry } from './services/sentryService';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { capturarConviteNaInicializacao } from './services/convitePendente';

// Inicializa o monitoramento antes dos demais serviços do aplicativo.
// VITE_SENTRY_DSN pode substituir a DSN padrão quando necessário.
inicializarSentry();

// Registra os elementos de PWA do Ionic (necessário para a câmera no navegador/WebView)
defineCustomElements(window);

// Inicializa o plugin nativo de Google Sign-In (no browser é um no-op silencioso)
initGoogleAuth();

// Guarda o convite do link que abriu o app ANTES da tela de atualização obrigatória,
// para ele continuar valendo depois que a pessoa atualizar o app por cima.
if (Capacitor.isNativePlatform()) capturarConviteNaInicializacao(CapacitorApp);

// Proteção cirúrgica contra reloads automáticos ao reconectar à internet ou atualizar Service Worker
if (typeof window !== 'undefined') {
  // Intercepta e previne reloads disparados no evento de reconexão de rede (online)
  window.addEventListener('online', (event) => {
    event.stopImmediatePropagation?.();
  }, true);

  // Se houver Service Worker ativo, previne recarregamentos automáticos no controllerchange
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', (event) => {
      event.stopImmediatePropagation?.();
    }, true);
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <VerificadorVersao>
        <App />
      </VerificadorVersao>
    </ErrorBoundary>
  </React.StrictMode>,
);
