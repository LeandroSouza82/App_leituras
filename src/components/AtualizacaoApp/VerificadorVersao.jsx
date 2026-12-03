import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { ArrowDownToLine } from 'lucide-react';
import { supabase } from '../../services/supabase';
import {
  avisoVersaoFechado, buscarConfigVersao, codigoDaInfo, fecharAvisoVersao, situacaoVersao,
} from '../../services/versaoAppService';
import './AtualizacaoApp.css';

// Intervalo mínimo entre consultas ao voltar para o app.
const INTERVALO_CONSULTA_MS = 10 * 60 * 1000;

export async function lerCodigoVersaoInstalada() {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    return codigoDaInfo(await CapacitorApp.getInfo());
  } catch {
    return null;
  }
}

export async function abrirDownloadApk(url) {
  try {
    await Browser.open({ url });
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export function BotaoBaixarVersao({ config, className = 'atualizacao-botao' }) {
  return (
    <button type="button" className={className} onClick={() => abrirDownloadApk(config.url)}>
      <ArrowDownToLine size={19} /> Baixar a versão {config.nome}
    </button>
  );
}

// Envolve o app inteiro: os filhos continuam montados (sincronização offline segue rodando)
// e a tela de atualização fica por cima quando a versão instalada está abaixo da mínima.
export default function VerificadorVersao({ children }) {
  const [estado, setEstado] = useState({ situacao: 'ok', config: null, instalada: null });
  const [avisoFechado, setAvisoFechado] = useState(false);
  const ultimaConsulta = useRef(0);

  const verificar = useCallback(async () => {
    if (Date.now() - ultimaConsulta.current < INTERVALO_CONSULTA_MS) return;
    ultimaConsulta.current = Date.now();
    const instalada = await lerCodigoVersaoInstalada();
    if (instalada === null) return;
    const config = await buscarConfigVersao(supabase);
    if (!config) return; // Sem rede ou sem configuração: nunca bloqueia.
    setEstado({ situacao: situacaoVersao(instalada, config), config, instalada });
    setAvisoFechado(avisoVersaoFechado(config));
  }, []);

  useEffect(() => {
    void verificar();
    if (!Capacitor.isNativePlatform()) return undefined;
    const ouvinte = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void verificar();
    });
    return () => { void ouvinte.then(item => item.remove()).catch(() => {}); };
  }, [verificar]);

  const { situacao, config } = estado;

  return (
    <>
      {children}
      {situacao === 'aviso' && !avisoFechado && config && (
        <div className="atualizacao-aviso" role="status">
          <p><strong>Nova versão {config.nome} disponível.</strong> Instale por cima, sem desinstalar.</p>
          <div className="atualizacao-aviso-acoes">
            <BotaoBaixarVersao config={config} className="atualizacao-botao atualizacao-botao--pequeno" />
            <button type="button" className="atualizacao-fechar" onClick={() => { fecharAvisoVersao(config); setAvisoFechado(true); }}>
              Agora não
            </button>
          </div>
        </div>
      )}
      {situacao === 'bloqueio' && config && (
        <div className="atualizacao-tela" role="alertdialog" aria-modal="true" aria-labelledby="atualizacao-titulo">
          <section className="atualizacao-cartao">
            <h1 id="atualizacao-titulo">Atualize o Fast Leituras</h1>
            <p>Esta versão do aplicativo não é mais compatível. Baixe a versão <strong>{config.nome}</strong> e instale <strong>por cima</strong>, sem desinstalar.</p>
            <p>Suas leituras e fotos ficam guardadas no aparelho e continuam sendo sincronizadas.</p>
            <BotaoBaixarVersao config={config} />
            <p className="atualizacao-dica">Se o Android pedir, permita instalar apps desta fonte. Depois de instalar, abra o Fast Leituras de novo.</p>
          </section>
        </div>
      )}
    </>
  );
}
