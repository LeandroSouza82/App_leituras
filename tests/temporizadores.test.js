import test from 'node:test';
import assert from 'node:assert/strict';
import { temporizadoresNativos } from '../src/utils/temporizadores.js';
import { agruparChamadas } from '../src/utils/pendentesLote.js';

// Imita o navegador: setTimeout/clearTimeout só aceitam `this` global ou vazio.
const comTemporizadoresDoNavegador = (corpo) => {
  const original = { set: globalThis.setTimeout, clear: globalThis.clearTimeout };
  const exigirThisGlobal = (nativo) => function (...args) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    return nativo(...args);
  };
  globalThis.setTimeout = exigirThisGlobal(original.set);
  globalThis.clearTimeout = exigirThisGlobal(original.clear);
  try { return corpo(); } finally {
    globalThis.setTimeout = original.set;
    globalThis.clearTimeout = original.clear;
  }
};

test('temporizadores podem ser chamados como método sem Illegal invocation', () => {
  comTemporizadoresDoNavegador(() => {
    const id = temporizadoresNativos.set(() => {}, 1000);
    assert.doesNotThrow(() => temporizadoresNativos.clear(id));
  });
});

test('agruparChamadas com os temporizadores padrão não quebra no navegador', async () => {
  let chamadas = 0;
  const agendar = comTemporizadoresDoNavegador(() => {
    const fn = agruparChamadas(() => { chamadas++; }, 5);
    assert.doesNotThrow(() => { fn(); fn(); });
    return fn;
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(chamadas, 1);
  agendar.cancelar();
});
