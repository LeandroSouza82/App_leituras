// Temporizadores do navegador embrulhados para poderem ser passados como objeto.
// No Android (WebView/Chrome), setTimeout e clearTimeout chamados como método de
// outro objeto (ex.: `timers.set(...)`) lançam "TypeError: Illegal invocation",
// porque perdem o `window` como `this`. As funções abaixo sempre chamam o global.

export const temporizadoresNativos = Object.freeze({
  set: (fn, esperaMs) => setTimeout(fn, esperaMs),
  clear: (id) => clearTimeout(id),
});
