// Núcleo da limpeza inteligente de fotos (sem imports de Capacitor/Supabase: tudo injetado).
//
// Regras de segurança — uma foto só sai do aparelho quando TODAS valem:
//   • não está em nenhuma fila offline (OFFLINE_QUEUE_KEYS) nem em foto_path_* do ciclo ativo;
//   • motivo "nuvem": pasta arquivada de mês anterior ao mês passado E o mesmo conteúdo
//     está registrado em leituras_detalhes da conta E o objeto existe no Storage.
//     "Mesmo conteúdo" = SHA-256 igual ao do caminho (fotos novas) ou, para fotos
//     antigas sem hash no caminho, tamanho + MD5 iguais ao eTag do objeto no Storage;
//   • motivo "ucondo": foto de pasta arquivada cujo condomínio/serviço/mês teve o envio ao
//     uCondo confirmado (robô concluído ou conferência manual) há mais de DIAS_CELULAR dias.
//     A nuvem apaga a foto 7 dias depois da confirmação; o celular guarda a cópia por mais tempo
//     para permitir o reenvio;
//   • motivo "duplicada": foto do lote atual que ninguém referencia e cuja cópia idêntica
//     (mesmo hash) já está numa pasta arquivada do mesmo condomínio.
// Fila ilegível = erro (nunca "fila vazia"). Na dúvida, a foto fica.

export const PASTA_BACKUPS = 'Backups';
export const DIAS_CELULAR = 60;
const DIA_MS = 24 * 60 * 60 * 1000;

/** Serviço pelo nome do arquivo: "Apto101_AGUA.jpg" -> "AGUA". */
export const servicoDoArquivo = (nome) => {
  const m = String(nome || '').match(/_(AGUA|GAS|ENERGIA)\.(jpe?g|png)$/i);
  return m ? m[1].toUpperCase() : null;
};
export const CHAVE_ULTIMA_LIMPEZA = 'limpeza_fotos_ultima';
const INTERVALO_AUTOMATICO = 24 * 60 * 60 * 1000;
const ARQUIVO_CICLO = /^(.+)_(\d{4})[-_](0[1-9]|1[0-2])_[0-9a-f]{8}[-_][0-9a-f]{4}[-_][0-9a-f]{4}[-_][0-9a-f]{4}[-_][0-9a-f]{12}$/i;
const HASH_NO_CAMINHO = /_([0-9a-f]{64})_/i;

const sanitizar = (nome) => String(nome || '').replace(/[^a-z0-9]/gi, '_');
const ehFoto = (nome) => /\.(jpe?g|png)$/i.test(nome) && !/\.tmp(\.|$)|\.anterior\./i.test(nome);
const ausente = (e) => e?.code === 'OS-PLUG-FILE-0008' || /not found|does not exist|enoent|no such/i.test(String(e?.message || e));

export const mesAnteriorDe = (ms) => {
  const d = new Date(ms);
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const bytesDeBase64 = (base64) => {
  const limpo = String(base64).includes(',') ? String(base64).split(',')[1] : String(base64);
  const binario = atob(limpo);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
};

export const sha256DeBase64 = async (base64) => {
  const bytes = bytesDeBase64(base64);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
};

export const caminhoStorageDaUrl = (url) => {
  if (!url || typeof url !== 'string') return null;
  const semQuery = url.split('?')[0];
  const m = semQuery.match(/fotos_leituras\/(.+)$/);
  const path = m ? m[1] : semQuery;
  try { return decodeURIComponent(path); } catch { return path; }
};

/** Tudo que estiver referenciado em filas ou no ciclo ativo fica protegido. */
export const montarProtecao = (storage, chavesFilas) => {
  const caminhos = new Set();
  const pares = new Set();
  const nomesGlobais = new Set();

  // armazenamentoOffline expõe chaves() já filtradas pela conta ativa.
  const chaves = typeof storage.chaves === 'function'
    ? storage.chaves()
    : Array.from({ length: storage.length }, (_, i) => storage.key(i));
  for (const key of chaves) {
    if (!key?.startsWith('foto_path_')) continue;
    const valor = storage.getItem(key);
    if (!valor) continue;
    // Só o caminho exato: o ciclo ativo aponta para o lote atual, nunca para a cópia da virada
    // (que tem o mesmo nome de arquivo e não pode ficar "em uso" por isso).
    caminhos.add(String(valor).replace(/\\/g, '/'));
  }

  for (const chave of chavesFilas) {
    const raw = storage.getItem(chave);
    if (raw === null) continue;
    const fila = JSON.parse(raw); // JSON inválido lança: a limpeza é abortada.
    if (!Array.isArray(fila)) throw new Error(`Fila offline ilegível (${chave}). Limpeza cancelada.`);
    for (const item of fila) {
      if (!item || typeof item !== 'object') continue;
      const photoPath = String(item.photoPath || '').replace(/\\/g, '/');
      const nome = String(item.fileName || photoPath.split('/').pop() || '').split('/').pop();
      if (photoPath) caminhos.add(photoPath);
      if (!nome) continue;
      const bases = new Set();
      const nomeCondo = item.condominio_nome || item.condominioNome;
      if (nomeCondo) bases.add(sanitizar(nomeCondo));
      const partes = photoPath.split('/');
      if (partes[0] === PASTA_BACKUPS && partes.length >= 3) bases.add(partes[1]);
      if (bases.size === 0) nomesGlobais.add(nome);
      for (const base of bases) pares.add(`${base}|${nome}`);
    }
  }

  return (foto) => caminhos.has(foto.path)
    || pares.has(`${foto.pasta}|${foto.nome}`)
    || pares.has(`${foto.base}|${foto.nome}`)
    || nomesGlobais.has(foto.nome);
};

export const criarLimpezaFotos = ({
  arquivos,            // { readdir, stat, readFile, deleteFile, rmdir }
  directory,           // Directory.Data
  storage,             // localStorage-like
  chavesFilas,         // OFFLINE_QUEUE_KEYS
  consultarNuvem,      // async () => [foto_url, ...] da conta atual
  confirmarStorage,    // async (paths) => Set(paths existentes)
  listarObjetosLegados = async () => [], // async () => [{ path, size, md5 }] do Storage (fotos sem hash no caminho)
  consultarEnviosUcondo = null, // async () => [{ condominio_nome, servico, mes: 'AAAA-MM', confirmado_em }]
  diasCelular = DIAS_CELULAR,
  md5 = null,          // (base64) => hex; sem ele, fotos antigas sem hash nunca são confirmadas
  agora = () => Date.now(),
  hash = sha256DeBase64,
}) => {
  const listarFotos = async () => {
    let pastas = [];
    try {
      pastas = (await arquivos.readdir({ path: PASTA_BACKUPS, directory })).files || [];
    } catch (e) {
      if (ausente(e)) return [];
      throw e;
    }
    const fotos = [];
    for (const entrada of pastas) {
      const pasta = entrada.name || entrada;
      if (entrada.type && entrada.type !== 'directory') continue;
      const m = String(pasta).match(ARQUIVO_CICLO);
      const base = m ? m[1] : pasta;
      let arquivosPasta = [];
      try {
        arquivosPasta = (await arquivos.readdir({ path: `${PASTA_BACKUPS}/${pasta}`, directory })).files || [];
      } catch (e) {
        if (ausente(e)) continue;
        throw e;
      }
      for (const arq of arquivosPasta) {
        const nome = arq.name || arq;
        if (!ehFoto(nome)) continue;
        const path = `${PASTA_BACKUPS}/${pasta}/${nome}`;
        let bytes = Number(arq.size);
        if (!Number.isFinite(bytes)) {
          try { bytes = Number((await arquivos.stat({ path, directory })).size) || 0; } catch { bytes = 0; }
        }
        fotos.push({ pasta, base, nome, path, bytes, arquivo: !!m, mesArquivado: m ? `${m[2]}-${m[3]}` : null });
      }
    }
    return fotos;
  };

  // Só os resumos (hex) ficam em cache. O conteúdo da foto é lido, resumido e descartado
  // na hora: guardar o base64 de milhares de fotos esgotava a memória do WebView.
  const cacheHash = new Map();
  const cacheMd5 = new Map();
  const resumir = async (foto, { comMd5 = false } = {}) => {
    const precisaSha = !cacheHash.has(foto.path);
    const precisaMd5 = comMd5 && md5 && !cacheMd5.has(foto.path);
    if (precisaSha || precisaMd5) {
      let { data } = await arquivos.readFile({ path: foto.path, directory });
      if (precisaSha) cacheHash.set(foto.path, await hash(data));
      if (precisaMd5) cacheMd5.set(foto.path, md5(data));
      data = null;
    }
    return { sha: cacheHash.get(foto.path), md5: cacheMd5.get(foto.path) };
  };
  const hashDe = async (foto) => (await resumir(foto)).sha;

  // Devolve o controle à tela de tempos em tempos e informa o progresso.
  let progresso = null;
  let feitas = 0;
  let total = 0;
  const passo = async () => {
    feitas++;
    if (feitas % 10 === 0 || feitas === total) {
      try { progresso?.({ feitas, total }); } catch {}
      await new Promise(r => setTimeout(r, 0));
    }
  };

  const analisar = async ({ incluirDuplicadas = true, usarNuvem = true, onProgresso = null } = {}) => {
    cacheHash.clear();
    cacheMd5.clear();
    progresso = onProgresso;
    feitas = 0;
    total = 0;
    const fotos = await listarFotos();
    const protegida = montarProtecao(storage, chavesFilas);
    const mesLimite = mesAnteriorDe(agora());
    const candidatos = [];
    const protegidasSet = new Set();
    let nuvemIndisponivel = false;
    const ucondo = { aguardando: 0, proximaLiberacao: null, semConfirmacao: 0 };

    // 1. Arquivos de meses antigos já confirmados na nuvem.
    const antigos = fotos.filter(f => f.arquivo && f.mesArquivado < mesLimite);
    const antigosLivres = antigos.filter(f => {
      if (protegida(f)) { protegidasSet.add(f.path); return false; }
      return true;
    });
    if (usarNuvem && antigosLivres.length > 0) {
      let hashesNuvem = null;
      const legadosNuvem = new Map(); // `${md5}:${bytes}` -> path (só objetos registrados em leituras_detalhes)
      try {
        hashesNuvem = new Map();
        const registradosSemHash = new Set();
        for (const url of await consultarNuvem()) {
          const path = caminhoStorageDaUrl(url);
          if (!path) continue;
          const m = path.match(HASH_NO_CAMINHO);
          if (m) hashesNuvem.set(m[1].toLowerCase(), path);
          else registradosSemHash.add(path);
        }
        if (md5 && registradosSemHash.size > 0) {
          for (const obj of await listarObjetosLegados()) {
            const md5Obj = String(obj?.md5 || '').replace(/"/g, '').toLowerCase();
            const bytesObj = Number(obj?.size);
            if (!registradosSemHash.has(obj?.path) || !/^[0-9a-f]{32}$/.test(md5Obj) || !Number.isFinite(bytesObj)) continue;
            legadosNuvem.set(`${md5Obj}:${bytesObj}`, obj.path);
          }
        }
      } catch (e) {
        nuvemIndisponivel = true;
        hashesNuvem = null;
      }
      if (hashesNuvem) {
        const comCopia = [];
        total += antigosLivres.length;
        for (const f of antigosLivres) {
          // Uma leitura só por foto: SHA-256 e, se houver fotos antigas na nuvem, MD5 junto.
          const { sha: h, md5: m } = await resumir(f, { comMd5: legadosNuvem.size > 0 });
          if (hashesNuvem.has(h)) comCopia.push({ f, remoto: hashesNuvem.get(h), h });
          else if (m) {
            const remotoLegado = legadosNuvem.get(`${m}:${f.bytes}`);
            if (remotoLegado) comCopia.push({ f, remoto: remotoLegado, h });
          }
          await passo();
        }
        let existentes = new Set();
        try {
          existentes = comCopia.length ? await confirmarStorage([...new Set(comCopia.map(c => c.remoto))]) : new Set();
        } catch {
          nuvemIndisponivel = true;
        }
        for (const { f, remoto, h } of comCopia) {
          if (existentes.has(remoto)) candidatos.push({ ...f, motivo: 'nuvem', hash: h, remoto });
        }
      }
    }

    // 1b. Arquivos cujo envio ao uCondo foi confirmado há mais de `diasCelular` dias.
    let enviosConsultados = false;
    if (usarNuvem && consultarEnviosUcondo) {
      const arquivadas = fotos.filter(f => f.arquivo && f.mesArquivado);
      if (arquivadas.length > 0) {
        let confirmacoes = null;
        try {
          confirmacoes = new Map();
          for (const c of await consultarEnviosUcondo()) {
            const quando = Date.parse(c?.confirmado_em);
            if (!c?.condominio_nome || !c?.servico || !c?.mes || !Number.isFinite(quando)) continue;
            const chave = `${sanitizar(c.condominio_nome)}|${String(c.servico).toUpperCase()}|${c.mes}`;
            confirmacoes.set(chave, Math.max(confirmacoes.get(chave) || 0, quando));
          }
          enviosConsultados = true;
        } catch {
          nuvemIndisponivel = true;
          confirmacoes = null;
        }
        if (confirmacoes) {
          const limite = agora() - diasCelular * DIA_MS;
          const jaCandidata = new Set(candidatos.map(c => c.path));
          for (const f of arquivadas) {
            if (jaCandidata.has(f.path)) continue;
            const servico = servicoDoArquivo(f.nome);
            if (!servico) continue;
            const confirmado = confirmacoes.get(`${f.base}|${servico}|${f.mesArquivado}`);
            if (!confirmado) { ucondo.semConfirmacao++; continue; }
            if (confirmado > limite) {
              ucondo.aguardando++;
              const libera = confirmado + diasCelular * DIA_MS;
              if (!ucondo.proximaLiberacao || libera < ucondo.proximaLiberacao) ucondo.proximaLiberacao = libera;
              continue;
            }
            if (protegida(f)) { protegidasSet.add(f.path); continue; }
            candidatos.push({ ...f, motivo: 'ucondo', hash: null, confirmadoEm: confirmado });
          }
        }
      }
    }

    // 2. Duplicadas: lote atual idêntico a uma cópia da virada (mesmo condomínio).
    if (incluirDuplicadas) {
      const arquivadasPorBase = new Map();
      for (const f of fotos.filter(x => x.arquivo)) {
        if (!arquivadasPorBase.has(f.base)) arquivadasPorBase.set(f.base, []);
        arquivadasPorBase.get(f.base).push(f);
      }
      const jaCandidata = new Set(candidatos.map(c => c.path));
      const pares = [];
      for (const f of fotos.filter(x => !x.arquivo)) {
        const copias = (arquivadasPorBase.get(f.base) || [])
          .filter(a => !jaCandidata.has(a.path) && a.bytes === f.bytes && a.nome.replace(/^\d+_(?=Apto)/, '') === f.nome);
        if (copias.length === 0) continue;
        if (protegida(f)) { protegidasSet.add(f.path); continue; }
        pares.push({ f, copias });
      }
      total += pares.length;
      for (const { f, copias } of pares) {
        const h = await hashDe(f);
        for (const copia of copias) {
          if (await hashDe(copia) === h) {
            candidatos.push({ ...f, motivo: 'duplicada', hash: h, copiaPath: copia.path, copiaBytes: copia.bytes });
            break;
          }
        }
        await passo();
      }
    }

    const resumo = (motivo) => {
      const lista = candidatos.filter(c => c.motivo === motivo);
      return { fotos: lista.length, bytes: lista.reduce((s, c) => s + c.bytes, 0) };
    };
    return {
      totalFotos: fotos.length,
      totalBytes: fotos.reduce((s, f) => s + f.bytes, 0),
      candidatos,
      bytesLiberaveis: candidatos.reduce((s, c) => s + c.bytes, 0),
      porMotivo: { nuvem: resumo('nuvem'), ucondo: resumo('ucondo'), duplicada: resumo('duplicada') },
      enviosConsultados,
      antigasNoAparelho: antigos.length,
      arquivadasNoAparelho: fotos.filter(f => f.arquivo).length,
      ucondo,
      protegidas: protegidasSet.size,
      nuvemIndisponivel,
    };
  };

  /** Revalida cada foto no momento de apagar; qualquer mudança faz a foto ficar. */
  const liberar = async (candidatos, { onProgresso = null } = {}) => {
    const protegida = montarProtecao(storage, chavesFilas);
    let apagadas = 0, bytes = 0, ignoradas = 0;
    const pastasTocadas = new Set();
    let n = 0;
    for (const c of candidatos) {
      n++;
      if (n % 10 === 0 || n === candidatos.length) {
        try { onProgresso?.({ feitas: n, total: candidatos.length }); } catch {}
        await new Promise(r => setTimeout(r, 0));
      }
      try {
        if (protegida(c)) { ignoradas++; continue; }
        const info = await arquivos.stat({ path: c.path, directory });
        if (Number(info.size) !== c.bytes) { ignoradas++; continue; }
        if (c.hash) {
          const { data } = await arquivos.readFile({ path: c.path, directory });
          if (await hash(data) !== c.hash) { ignoradas++; continue; }
        } else if (c.motivo !== 'ucondo') { ignoradas++; continue; }
        if (c.motivo === 'duplicada') {
          const copia = await arquivos.stat({ path: c.copiaPath, directory });
          if (Number(copia.size) !== c.copiaBytes) { ignoradas++; continue; }
        }
        await arquivos.deleteFile({ path: c.path, directory });
        apagadas++;
        bytes += c.bytes;
        pastasTocadas.add(c.pasta);
      } catch {
        ignoradas++;
      }
    }
    for (const pasta of pastasTocadas) {
      try {
        const { files } = await arquivos.readdir({ path: `${PASTA_BACKUPS}/${pasta}`, directory });
        if (!files || files.length === 0) await arquivos.rmdir({ path: `${PASTA_BACKUPS}/${pasta}`, directory });
      } catch {}
    }
    return { apagadas, bytes, ignoradas };
  };

  /** No máximo 1x/24h; só a regra "nuvem" (nunca duplicadas sem o usuário ver). */
  const limpezaAutomatica = async () => {
    const ultima = Number(storage.getItem(CHAVE_ULTIMA_LIMPEZA) || 0);
    if (ultima && agora() - ultima < INTERVALO_AUTOMATICO) return null;
    const analise = await analisar({ incluirDuplicadas: false });
    if (analise.nuvemIndisponivel) return null;
    const resultado = await liberar(analise.candidatos);
    storage.setItem(CHAVE_ULTIMA_LIMPEZA, String(agora()));
    return resultado;
  };

  return { analisar, liberar, limpezaAutomatica };
};

export const formatarBytes = (b) => {
  const n = Number(b) || 0;
  if (n < 1024 * 1024) return `${Math.max(0, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',')} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1).replace('.', ',')} GB`;
};

const dataCurta = (ms) => {
  const d = new Date(ms);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** Texto do "Nada para liberar", explicando por que cada grupo de fotos ficou no aparelho. */
export const mensagemNadaParaLiberar = (a) => {
  if (a.nuvemIndisponivel) return 'Sem conexão com a nuvem agora. Nada foi apagado; tente de novo com internet.';
  if (!a.arquivadasNoAparelho) return 'Nada para liberar: o aparelho só tem os lotes atuais dos condomínios, que são mantidos.';
  const linhas = [`Nada para liberar agora. Das ${a.arquivadasNoAparelho} foto(s) arquivadas no aparelho:`];
  if (a.ucondo?.aguardando) {
    linhas.push(`• ${a.ucondo.aguardando} já foram enviadas ao uCondo e ficam 60 dias no celular` +
      (a.ucondo.proximaLiberacao ? ` (as primeiras saem a partir de ${dataCurta(a.ucondo.proximaLiberacao)}).` : '.'));
  }
  if (a.ucondo?.semConfirmacao) linhas.push(`• ${a.ucondo.semConfirmacao} não têm envio confirmado ao uCondo e ficam guardadas.`);
  if (a.protegidas) linhas.push(`• ${a.protegidas} aguardam envio para a nuvem e ficam protegidas.`);
  return linhas.join('\n');
};
