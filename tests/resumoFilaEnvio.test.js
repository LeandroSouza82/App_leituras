import test from 'node:test';
import assert from 'node:assert/strict';
import { resumirFilaRestante, mensagemResultadoSync } from '../src/utils/resumoFilaEnvio.js';

const pertence = (item, arquivo) => item.photoPath === arquivo.path;
const dono = (item) => item._offline_user_id || null;
const arq = (n) => ({ name: `Apto${n}.jpg`, path: `Backups/Selenita/Apto${n}.jpg` });
const item = (n, extra = {}) => ({ photoPath: `Backups/Selenita/Apto${n}.jpg`, fileName: `Apto${n}.jpg`, _offline_user_id: 'eu', ...extra });

test('aviso conta as mesmas fotos que os cards e separa o resto', () => {
  const lotes = [{ arquivos: [arq(1), arq(2), arq(3)] }];
  const fila = [
    item(1), item(2), item(3),                       // 3 fotos nos cards
    item(9),                                         // foto apagada do aparelho
    { fileName: null, sem_medidor: true, _offline_user_id: 'eu' }, // sem foto
    item(8, { _offline_user_id: 'outra' }),          // outra conta
  ];
  const r = resumirFilaRestante(fila, lotes, pertence, dono, 'eu');
  assert.deepEqual(r, { fotos: 3, semFoto: 1, fotoNaoEncontrada: 1, outraConta: 1, total: 6 });
  const msg = mensagemResultadoSync(r);
  assert.match(msg, /Faltam 3 fotos/);
  assert.match(msg, /1 leitura sem foto/);
  assert.match(msg, /não está mais no aparelho/);
  assert.match(msg, /1 leitura de outra conta/);
});

test('fila vazia: tudo enviado', () => {
  const r = resumirFilaRestante([], [{ arquivos: [arq(1)] }], pertence, dono, 'eu');
  assert.equal(r.total, 0);
  assert.match(mensagemResultadoSync(r), /Todas as fotos foram enviadas/);
});

test('só fotos: sem seção "Fora dos cards"', () => {
  const r = resumirFilaRestante([item(1)], [{ arquivos: [arq(1)] }], pertence, dono, 'eu');
  const msg = mensagemResultadoSync(r);
  assert.match(msg, /Falta.* 1 foto /);
  assert.doesNotMatch(msg, /Fora dos cards/);
});
