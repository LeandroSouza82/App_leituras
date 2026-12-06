// Helpers puros do menu "Lotes Offline" (sem Capacitor/React, testáveis com node --test).
//
// Pastas em Directory.Data/Backups:
//   <Nome>                      -> lote atual (Apto<unidade>_<SERVICO>.jpg, sobrescrito a cada mês)
//   <Nome>_<AAAA-MM>_<uuid>     -> arquivo criado na virada mensal (cicloMensalService.criarArquivoCiclo).
//                                  Só o nome passa por sanitizeName: mês e uuid mantêm os hífens.

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_LONGOS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

const ARQUIVO_CICLO = /^(.+)_(\d{4})[-_](0[1-9]|1[0-2])_[0-9a-f]{8}[-_][0-9a-f]{4}[-_][0-9a-f]{4}[-_][0-9a-f]{4}[-_][0-9a-f]{12}$/i;

export const sanitizarNomePasta = (nome) => String(nome || '').replace(/[^a-z0-9]/gi, '_');

/** Separa o nome da pasta em base + mês arquivado (quando é pasta da virada mensal). */
export const interpretarPastaLote = (nomePasta) => {
  const match = String(nomePasta).match(ARQUIVO_CICLO);
  if (!match) return { base: nomePasta, arquivo: false, mesArquivado: null };
  return { base: match[1], arquivo: true, mesArquivado: `${match[2]}-${match[3]}` };
};

/** Resolve o nome real do condomínio a partir da pasta (acentos viram "_" no disco). */
export const resolverNomeCondominio = (base, condominios = []) => {
  const encontrado = condominios.find(c => c?.nome && sanitizarNomePasta(c.nome) === base);
  return encontrado ? encontrado.nome : String(base).replace(/_+/g, ' ').trim();
};

export const normalizarMtime = (valor) => {
  const n = Number(valor);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n < 1e12 ? n * 1000 : n; // alguns plugins retornam segundos
};

export const chaveMes = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const rotuloMesCurto = (chave) => {
  const [ano, mes] = String(chave).split('-');
  return `${MESES[Number(mes) - 1]}/${ano}`;
};

export const rotuloMesLongo = (chave) => {
  const [ano, mes] = String(chave).split('-');
  return `${MESES_LONGOS[Number(mes) - 1]} de ${ano}`;
};

export const formatarDataFoto = (ms) => {
  if (!ms) return '';
  const d = new Date(ms);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const formatarDataHora = (ms, agora = Date.now()) => {
  if (!ms) return 'sem data';
  const d = new Date(ms);
  const hoje = new Date(agora);
  const ontem = new Date(agora - 86400000);
  const hora = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const mesmoDia = (a, b) => a.toDateString() === b.toDateString();
  if (mesmoDia(d, hoje)) return `hoje, ${hora}`;
  if (mesmoDia(d, ontem)) return `ontem, ${hora}`;
  return `${formatarDataFoto(ms)}/${d.getFullYear()}, ${hora}`;
};

/** Nome curto da unidade para a miniatura: "Apto101_AGUA.jpg" -> "101". */
export const unidadeDoArquivo = (nome) => String(nome).replace(/^\d+_(?=Apto)/, '').split('_')[0].replace(/^Apto/, '');

/** Agrupa as fotos de um lote por mês (mais recente primeiro). */
export const agruparFotosPorMes = (arquivos) => {
  const grupos = new Map();
  for (const arq of arquivos) {
    const chave = arq.mtime ? chaveMes(arq.mtime) : 'sem-data';
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(arq);
  }
  return [...grupos.entries()]
    .sort(([a], [b]) => (a === 'sem-data' ? 1 : b === 'sem-data' ? -1 : b.localeCompare(a)))
    .map(([chave, fotos]) => ({
      chave,
      rotulo: chave === 'sem-data' ? 'Sem data' : rotuloMesLongo(chave),
      fotos: [...fotos].sort((x, y) => (y.mtime || 0) - (x.mtime || 0)),
    }));
};

/** Lotes atuais primeiro (foto mais recente no topo); depois os arquivos da virada (mês mais recente no topo). */
export const ordenarLotes = (lotes) => [...lotes].sort((a, b) => {
  if (a.arquivo !== b.arquivo) return a.arquivo ? 1 : -1;
  if (a.arquivo) {
    const porMes = String(b.mesArquivado).localeCompare(String(a.mesArquivado));
    if (porMes) return porMes;
  }
  const porData = (b.ultimaFoto || 0) - (a.ultimaFoto || 0);
  return porData || String(a.nome).localeCompare(String(b.nome), 'pt-BR');
});

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const filtrarLotes = (lotes, busca) => {
  const termo = semAcento(busca).trim();
  if (!termo) return lotes;
  return lotes.filter(l => semAcento(l.nome).includes(termo));
};

/**
 * Grupos de fotos de um lote. Lote arquivado na virada: um grupo só, pelo mês do ciclo,
 * porque a data do arquivo é a da cópia (ex.: todas "01/11 04:14"), não a da foto.
 */
export const gruposDoLote = (lote) => (lote?.arquivo && lote.mesArquivado
  ? [{ chave: lote.mesArquivado, rotulo: `${rotuloMesLongo(lote.mesArquivado)} (arquivado)`, fotos: lote.arquivos || [] }]
  : agruparFotosPorMes(lote?.arquivos || []));

/** Conta fotos por serviço a partir do nome ("Apto101_AGUA.jpg", "3_Apto202_GAS.jpg"). */
export const contarServicos = (arquivos = []) => {
  const total = { agua: 0, gas: 0, energia: 0 };
  for (const arq of arquivos) {
    const m = String(arq?.name || '').match(/_(AGUA|GAS|ENERGIA)\.(jpe?g|png)$/i);
    if (m) total[m[1].toLowerCase()]++;
  }
  return total;
};

export const plural = (n, singular, pluralTexto) => `${n} ${n === 1 ? singular : pluralTexto}`;

/** Mês (AAAA-MM) de uma data no horário de Brasília (UTC-3), igual ao banco. */
export const mesBrasilia = (iso) => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t - 3 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

const normalizarNome = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/**
 * Marca confirmadaUcondo nas fotos cujo condomínio + serviço + mês da leitura teve envio
 * confirmado no uCondo (robô ou conferência manual) depois da leitura.
 * envios: [{ condominio_nome, servico, mes: 'AAAA-MM', confirmado_em }]
 */
export const marcarConfirmadasUcondo = (itens = [], envios = []) => {
  const confirmados = new Map();
  for (const e of envios || []) {
    const chave = `${normalizarNome(e.condominio_nome)}|${String(e.servico || '').toUpperCase()}|${e.mes}`;
    const quando = Date.parse(e.confirmado_em) || 0;
    confirmados.set(chave, Math.max(confirmados.get(chave) || 0, quando));
  }
  for (const item of itens) {
    if (item.isPending) continue;
    const mes = mesBrasilia(item.data_leitura || item.created_at);
    const chave = `${normalizarNome(item.condominio_nome)}|${String(item.servico || '').toUpperCase()}|${mes}`;
    const quando = confirmados.get(chave);
    const leitura = Date.parse(item.data_leitura || item.created_at) || 0;
    if (quando && quando >= leitura) item.confirmadaUcondo = true;
  }
  return itens;
};

/**
 * Busca Online: agrupa por condomínio + mês da leitura, com contagens para o card.
 * Meses mais recentes primeiro; dentro do mês, por nome.
 */
export const agruparFotosOnline = (itens = []) => {
  const grupos = new Map();
  for (const item of itens) {
    const nome = item.condominio_nome || 'Condomínio Desconhecido';
    const mes = mesBrasilia(item.data_leitura || item.created_at) || 'sem-data';
    const chave = `${item.condominio_id || 'legado:' + nome}|${mes}`;
    if (!grupos.has(chave)) {
      grupos.set(chave, { chave, nome, mes, pathFisico: 'online_' + chave, arquivos: [],
        stats: { agua: 0, gas: 0, energia: 0, enviadas: 0, pendentes: 0 }, ultima: 0 });
    }
    const g = grupos.get(chave);
    g.arquivos.push(item);
    const servico = String(item.servico || '').toUpperCase();
    if (servico === 'AGUA') g.stats.agua++;
    else if (servico === 'GAS') g.stats.gas++;
    else if (servico === 'ENERGIA') g.stats.energia++;
    if (item.enviadaUcondo || item.confirmadaUcondo) g.stats.enviadas++;
    if (item.isPending) g.stats.pendentes++;
    g.ultima = Math.max(g.ultima, Date.parse(item.data_leitura || item.created_at) || 0);
  }
  return [...grupos.values()].sort((a, b) =>
    (a.mes === 'sem-data') - (b.mes === 'sem-data') || b.mes.localeCompare(a.mes) || a.nome.localeCompare(b.nome, 'pt-BR'));
};
