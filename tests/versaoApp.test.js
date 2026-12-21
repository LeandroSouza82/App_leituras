import test from 'node:test';
import assert from 'node:assert/strict';
import {
  avisoVersaoFechado, buscarConfigVersao, buscarConfigVersaoPublica, codigoDaInfo, fecharAvisoVersao,
  normalizarConfigVersao, situacaoVersao,
} from '../src/services/versaoAppService.js';

const linha = {
  versao_minima_codigo: 33,
  versao_atual_codigo: 34,
  versao_atual_nome: '1.2.21',
  url_apk: 'https://github.com/LeandroSouza82/App_leituras/releases/download/v1.2.21/Fast-Leituras-1.2.21.apk',
};
const config = normalizarConfigVersao(linha);

function storageFalso() {
  const dados = new Map();
  return { getItem: chave => dados.get(chave) ?? null, setItem: (chave, valor) => dados.set(chave, String(valor)) };
}

test('normaliza a configuração e recusa dados inconsistentes', () => {
  assert.deepEqual(config, { minima: 33, atual: 34, nome: '1.2.21', url: linha.url_apk });
  assert.equal(normalizarConfigVersao(null), null);
  assert.equal(normalizarConfigVersao({ ...linha, url_apk: 'http://exemplo.com/a.apk' }), null);
  assert.equal(normalizarConfigVersao({ ...linha, versao_atual_codigo: 30 }), null);
  assert.equal(normalizarConfigVersao({ ...linha, versao_atual_nome: 'nova' }), null);
});

test('bloqueia abaixo da mínima, avisa abaixo da atual e nunca bloqueia sem dados', () => {
  assert.equal(situacaoVersao(32, config), 'bloqueio');
  assert.equal(situacaoVersao(33, config), 'aviso');
  assert.equal(situacaoVersao(34, config), 'ok');
  assert.equal(situacaoVersao(35, config), 'ok');
  assert.equal(situacaoVersao(null, config), 'ok');
  assert.equal(situacaoVersao(32, null), 'ok');
});

test('lê o versionCode do App.getInfo', () => {
  assert.equal(codigoDaInfo({ build: '34' }), 34);
  assert.equal(codigoDaInfo({ build: 34 }), 34);
  assert.equal(codigoDaInfo({ build: '' }), null);
  assert.equal(codigoDaInfo(null), null);
});

test('o aviso fechado vale só para aquela versão', () => {
  const storage = storageFalso();
  assert.equal(avisoVersaoFechado(config, storage), false);
  fecharAvisoVersao(config, storage);
  assert.equal(avisoVersaoFechado(config, storage), true);
  assert.equal(avisoVersaoFechado({ ...config, atual: 35 }, storage), false);
});

test('consulta pelo cliente do Supabase e tolera erro', async () => {
  const cliente = resultado => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => resultado }) }) }),
  });
  assert.deepEqual(await buscarConfigVersao(cliente({ data: linha, error: null })), config);
  assert.equal(await buscarConfigVersao(cliente({ data: null, error: { message: 'x' } })), null);
  assert.equal(await buscarConfigVersao({ from: () => { throw new Error('offline'); } }), null);
});

test('consulta pública usa a chave anônima e tolera falhas', async () => {
  const env = { VITE_SUPABASE_URL: 'https://exemplo.supabase.co/', VITE_SUPABASE_ANON_KEY: 'chave' };
  let pedido;
  const ok = async (url, opcoes) => { pedido = { url, opcoes }; return { ok: true, json: async () => [linha] }; };
  assert.deepEqual(await buscarConfigVersaoPublica(env, ok), config);
  assert.ok(pedido.url.startsWith('https://exemplo.supabase.co/rest/v1/app_versao?plataforma=eq.android'));
  assert.equal(pedido.opcoes.headers.apikey, 'chave');
  assert.equal(await buscarConfigVersaoPublica(env, async () => ({ ok: false })), null);
  assert.equal(await buscarConfigVersaoPublica(env, async () => { throw new Error('offline'); }), null);
  assert.equal(await buscarConfigVersaoPublica({}, ok), null);
});

test('convite oferece o APK da última release do GitHub quando é a mais nova', async () => {
  const { buscarUltimaReleaseGithub, normalizarReleaseGithub, versaoMaisNova, compararVersoes } = await import('../src/services/versaoAppService.js');
  const release = {
    tag_name: 'v1.2.39', draft: false, prerelease: false,
    assets: [{ name: 'Fast-Leituras-1.2.39.apk', browser_download_url: 'https://github.com/LeandroSouza82/App_leituras/releases/download/v1.2.39/Fast-Leituras-1.2.39.apk' }],
  };
  const github = await buscarUltimaReleaseGithub(async () => ({ ok: true, json: async () => release }));
  assert.deepEqual(github, { nome: '1.2.39', url: release.assets[0].browser_download_url });
  assert.equal(await buscarUltimaReleaseGithub(async () => ({ ok: false })), null);
  assert.equal(await buscarUltimaReleaseGithub(async () => { throw new Error('offline'); }), null);
  assert.equal(normalizarReleaseGithub({ ...release, prerelease: true }), null);
  assert.equal(normalizarReleaseGithub({ ...release, assets: [{ name: 'x.apk', browser_download_url: 'https://outro.site/x.apk' }] }), null);

  assert.ok(compararVersoes('1.2.39', '1.2.4') > 0);
  assert.equal(versaoMaisNova(github, { nome: '1.2.34', url: 'https://a/1.apk' }).nome, '1.2.39');
  assert.equal(versaoMaisNova(null, { nome: '1.2.40', url: 'https://a/2.apk' }, github).nome, '1.2.40');
  assert.equal(versaoMaisNova(null, null), null);
});

test('aviso fechado vale só para a sessão do app (sessionStorage)', async () => {
  const { readFileSync } = await import('node:fs');
  const fonte = readFileSync(new URL('../src/services/versaoAppService.js', import.meta.url), 'utf8');
  assert.match(fonte, /avisoVersaoFechado\(config, storage = globalThis\.sessionStorage\)/);
  assert.match(fonte, /fecharAvisoVersao\(config, storage = globalThis\.sessionStorage\)/);
});
