import test from 'node:test';
import assert from 'node:assert/strict';
import { marcarConviteEncerrado } from '../src/services/conviteEquipe.js';
import {
  CHAVE_CONVITE_PENDENTE, capturarConviteNaInicializacao, guardarConvitePendente,
  lerConvitePendente, limparConvitePendente,
} from '../src/services/convitePendente.js';

const TOKEN = 'a'.repeat(64);
const OUTRO = 'b'.repeat(64);
const memoria = () => {
  const dados = new Map();
  return { getItem: k => dados.get(k) ?? null, setItem: (k, v) => dados.set(k, String(v)), removeItem: k => dados.delete(k) };
};

test('guarda e lê o convite pendente', () => {
  const s = memoria();
  assert.equal(guardarConvitePendente(TOKEN, 'link', s), true);
  assert.equal(lerConvitePendente(s), TOKEN);
  assert.equal(guardarConvitePendente('invalido', 'link', s), false);
  assert.equal(lerConvitePendente(s), TOKEN);
});

test('link de abertura repetido não reabre convite já fechado', () => {
  const s = memoria();
  marcarConviteEncerrado(TOKEN, s);
  assert.equal(guardarConvitePendente(TOKEN, 'abertura', s), false);
  assert.equal(lerConvitePendente(s), null);
  // tocar no link de novo, com o app aberto, vale
  assert.equal(guardarConvitePendente(TOKEN, 'link', s), true);
});

test('limpar só remove o convite informado', () => {
  const s = memoria();
  guardarConvitePendente(TOKEN, 'link', s);
  limparConvitePendente(OUTRO, s);
  assert.equal(lerConvitePendente(s), TOKEN);
  limparConvitePendente(TOKEN, s);
  assert.equal(s.getItem(CHAVE_CONVITE_PENDENTE), null);
});

test('inicialização guarda o convite do link que abriu o app', async () => {
  const s = memoria();
  const app = {
    addListener: () => Promise.resolve({ remove() {} }),
    getLaunchUrl: () => Promise.resolve({ url: `com.fastleituras.app://convite?token=${TOKEN}` }),
  };
  const parar = capturarConviteNaInicializacao(app, s);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(lerConvitePendente(s), TOKEN);
  parar();
});
