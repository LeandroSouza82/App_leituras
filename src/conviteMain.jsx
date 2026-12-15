import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownToLine, Copy, Smartphone } from 'lucide-react';
import logo from './assets/icon.png';
import { abrirConviteAndroid, lerTokenConvite, linkConvite, URL_CONVITE, urlApkConvite } from './services/conviteEquipe';
import { buscarConfigVersaoPublica, buscarUltimaReleaseGithub, versaoMaisNova } from './services/versaoAppService';
import './convite.css';

// O link oferece sempre o APK mais novo entre a última release do GitHub e a tabela app_versao
// do Supabase. Se nenhuma responder, vale a URL do build e, por último, o APK oficial fixo.
const APK_PADRAO = { nome: '1.2.39', url: 'https://github.com/LeandroSouza82/App_leituras/releases/download/v1.2.39/Fast-Leituras-1.2.39.apk' };
const apkDoBuild = urlApkConvite(import.meta.env);
const versaoPadrao = apkDoBuild ? { nome: null, url: apkDoBuild } : APK_PADRAO;
const consultaVersao = Promise.all([buscarUltimaReleaseGithub(), buscarConfigVersaoPublica(import.meta.env)])
  .then(([github, supabase]) => versaoMaisNova(github, supabase && { nome: supabase.nome, url: supabase.url }, APK_PADRAO));
const root = createRoot(document.getElementById('root'));

// Tempo para o Android trocar para o app. Se a página continuar visível, o app não abriu.
const ESPERA_ABRIR_APP_MS = 2500;

function atualizarConvite() {
  const { pathname, search, hash } = window.location;
  const token = lerTokenConvite(new URL(pathname + search + hash, URL_CONVITE));
  if (token && search) {
    window.history.replaceState(null, '', new URL(URL_CONVITE).pathname + '#token=' + token);
  }
  root.render(<PaginaConvite key={token || 'sem-token'} token={token} />);
}

function BotaoCopiarLink({ token }) {
  const [estado, setEstado] = useState('');
  const link = linkConvite(token);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link);
      setEstado('copiado');
    } catch {
      setEstado('manual');
    }
  }

  return (
    <>
      <button type="button" className="equipes-secundario convite-botao" onClick={copiar}>
        <Copy size={19} /> {estado === 'copiado' ? 'Link copiado' : 'Copiar link do convite'}
      </button>
      {estado === 'manual' && (
        <input className="convite-link" aria-label="Link do convite" value={link} readOnly onFocus={event => event.target.select()} />
      )}
    </>
  );
}

function PaginaConvite({ token }) {
  const [naoAbriu, setNaoAbriu] = useState(false);
  const [versao, setVersao] = useState(versaoPadrao);
  const espera = useRef(null);
  const apk = versao.url;
  const nomeVersao = versao.nome ? `versão ${versao.nome}` : 'versão mais nova';

  useEffect(() => {
    let ativo = true;
    consultaVersao.then(config => { if (ativo && config) setVersao({ nome: config.nome, url: config.url }); });
    return () => { ativo = false; };
  }, []);

  useEffect(() => {
    const aoSair = () => {
      if (document.visibilityState === 'hidden') clearTimeout(espera.current);
    };
    document.addEventListener('visibilitychange', aoSair);
    return () => {
      document.removeEventListener('visibilitychange', aoSair);
      clearTimeout(espera.current);
    };
  }, []);

  function tentarAbrir() {
    setNaoAbriu(false);
    clearTimeout(espera.current);
    espera.current = setTimeout(() => {
      if (document.visibilityState === 'visible') setNaoAbriu(true);
    }, ESPERA_ABRIR_APP_MS);
  }

  if (!token) {
    return (
      <main className="convite-pagina">
        <section className="convite-cartao" aria-labelledby="convite-titulo">
          <img src={logo} width="72" height="72" alt="Fast Leituras" />
          <h1 id="convite-titulo">Convite indisponível</h1>
          <p>Abra o link completo ou peça um novo convite ao responsável pela equipe.</p>
        </section>
      </main>
    );
  }

  return (
    <main className="convite-pagina">
      <section className="convite-cartao" aria-labelledby="convite-titulo">
        <img src={logo} width="72" height="72" alt="Fast Leituras" />
        <h1 id="convite-titulo">Você foi convidado para o Fast Leituras</h1>
        <p>Abra o aplicativo, entre com sua conta Google (Gmail) e aceite o convite. Os condomínios da sua equipe vão aparecer no app.</p>

        <h2 className="convite-subtitulo">Já tem o app instalado?</h2>
        <a className="equipes-primario" href={abrirConviteAndroid(token)} onClick={tentarAbrir}>
          <Smartphone size={19} /> Abrir o Fast Leituras
        </a>

        <div className="convite-aviso convite-atualizar">
          <strong>Atualize antes de abrir.</strong>
          <p>Se o seu app é de uma versão anterior à {versao.nome || 'mais nova'}, o convite pode não funcionar. Baixe a {nomeVersao} e instale <strong>por cima</strong>, sem desinstalar: suas leituras e fotos não são apagadas. Depois volte aqui e toque em <strong>Abrir o Fast Leituras</strong>.</p>
          <p>Para ver a sua versão: Configurações do Android → Apps → Fast Leituras.</p>
          <a className="equipes-secundario convite-botao" href={apk} referrerPolicy="no-referrer">
            <ArrowDownToLine size={19} /> Baixar a {nomeVersao}
          </a>
        </div>

        {naoAbriu && (
          <div className="convite-aviso" role="status">
            <strong>O app não abriu?</strong>
            <p>Se ainda não instalou, siga os passos abaixo. Se já instalou, copie o link, abra o Chrome, cole na barra de endereço e toque em <strong>Abrir o Fast Leituras</strong> de novo.</p>
          </div>
        )}

        <h2 className="convite-subtitulo">Ainda não tem o app?</h2>
        <ol className="convite-passos">
          <li><strong>Copie o link do convite</strong> no botão abaixo. Assim você não perde o convite durante a instalação.</li>
          <li>
            {apk
              ? <>Baixe e instale o APK ({nomeVersao}).</>
              : <>Peça o APK atualizado a quem enviou o convite e instale.</>}
          </li>
          <li>Abra o Fast Leituras. Na tela de login, toque em <strong>Tenho um link de convite</strong> e cole o link. Ou volte a esta página e toque em <strong>Abrir o Fast Leituras</strong>.</li>
        </ol>
        <BotaoCopiarLink token={token} />
        {apk && (
          <a className="equipes-secundario" href={apk} referrerPolicy="no-referrer">
            <ArrowDownToLine size={19} /> Baixar o APK ({nomeVersao})
          </a>
        )}
        <p>Se abriu pelo WhatsApp e o botão não respondeu, abra este link no Chrome do Android.</p>
      </section>
    </main>
  );
}

atualizarConvite();
window.addEventListener('hashchange', atualizarConvite);
