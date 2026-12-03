export const URL_CONVITE = 'https://fastleitura.appviper.com.br/convite';
export const APP_ANDROID = 'com.fastleituras.app';
export const TOKEN_CONVITE = /^[a-f0-9]{64}$/;

export function lerTokenConvite(endereco) {
  if (!endereco) return null;
  try {
    const url = new URL(endereco);
    const web = url.origin === new URL(URL_CONVITE).origin && url.pathname.replace(/\/$/, '') === '/convite';
    const app = url.protocol === APP_ANDROID + ':' && url.hostname === 'convite' && (!url.pathname || url.pathname === '/');
    if (!web && !app) return null;
    const fragmento = new URLSearchParams(url.hash.slice(1));
    const token = fragmento.get('token') ?? fragmento.get('convite')
      ?? url.searchParams.get('token') ?? url.searchParams.get('convite');
    return TOKEN_CONVITE.test(token || '') ? token : null;
  } catch {
    return null;
  }
}

export function linkConvite(token) {
  if (!TOKEN_CONVITE.test(token || '')) throw new Error('O código do convite está inválido.');
  return URL_CONVITE + '#token=' + token;
}

export function abrirConviteAndroid(token) {
  const retorno = encodeURIComponent(linkConvite(token));
  return 'intent://convite?token=' + token + '#Intent;scheme=' + APP_ANDROID
    + ';package=' + APP_ANDROID + ';S.browser_fallback_url=' + retorno + ';end';
}

export function urlApkOficial(endereco) {
  try {
    const url = new URL(endereco);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

// Lê a URL do APK definida no build (VITE_FAST_LEITURAS_APK_URL, com a variável antiga como alternativa).
export function urlApkConvite(env) {
  return urlApkOficial(env?.VITE_FAST_LEITURAS_APK_URL) ?? urlApkOficial(env?.VITE_FAST_LEITURAS_ANDROID_URL);
}

// O texto só promete o download na página quando o APK está configurado no build.
export function mensagemConviteWhatsApp(link, temApk) {
  const instalar = temApk
    ? 'Se ainda não tem o app, baixe o APK na mesma página. Depois de instalar, volte a este link e toque em Abrir o Fast Leituras de novo.'
    : 'Se ainda não tem o app instalado, me avise que eu te envio o APK. Depois de instalar, volte a este link e toque em Abrir o Fast Leituras.';
  return 'Oi! Estou te convidando para fazer parte da equipe Fast Leituras.\n\n'
    + 'Abra o link e toque em Abrir o Fast Leituras. ' + instalar + '\n\n'
    + 'Entre com sua conta Google (Gmail) e aceite o convite para ver os condomínios que liberei.\n\n' + link;
}

// aoReceber(token, origem): origem 'link' quando o convite chega com o app aberto,
// 'abertura' quando vem do link que abriu o app (o Android pode repetir esse link ao restaurar o app).
export function ouvirConvitesAndroid(app, aoReceber, aoReceberOutroLink) {
  let ativo = true;
  let recebeuConviteComAppAberto = false;

  const listener = app.addListener('appUrlOpen', ({ url }) => {
    if (!ativo) return;
    const token = lerTokenConvite(url);
    if (token) {
      recebeuConviteComAppAberto = true;
      aoReceber(token, 'link');
    } else {
      aoReceberOutroLink(url);
    }
  });

  app.getLaunchUrl().then(abertura => {
    if (!ativo || recebeuConviteComAppAberto) return;
    const token = lerTokenConvite(abertura?.url);
    if (token) aoReceber(token, 'abertura');
  }).catch(() => {});

  return () => {
    ativo = false;
    listener.then(handle => handle.remove()).catch(() => {});
  };
}

const CHAVE_CONVITES_ENCERRADOS = 'fast_leituras_convites_encerrados';

// Guarda os convites que a pessoa já fechou neste aparelho, para não reabrir a tela
// quando o Android repete o link de abertura ao restaurar o app.
export function conviteJaEncerrado(token, storage = globalThis.localStorage) {
  try {
    return JSON.parse(storage.getItem(CHAVE_CONVITES_ENCERRADOS) || '[]').includes(token);
  } catch {
    return false;
  }
}

export function marcarConviteEncerrado(token, storage = globalThis.localStorage) {
  if (!TOKEN_CONVITE.test(token || '')) return;
  try {
    const lista = JSON.parse(storage.getItem(CHAVE_CONVITES_ENCERRADOS) || '[]').filter(item => item !== token);
    storage.setItem(CHAVE_CONVITES_ENCERRADOS, JSON.stringify([...lista, token].slice(-20)));
  } catch {
    storage.setItem(CHAVE_CONVITES_ENCERRADOS, JSON.stringify([token]));
  }
}
