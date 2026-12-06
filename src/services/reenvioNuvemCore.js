// Reenvio de fotos do celular para a nuvem (núcleo puro, dependências injetadas).
//
// Depois do envio ao uCondo, a limpeza da nuvem apaga a foto do Storage, mas a leitura
// continua em leituras_detalhes com o mesmo foto_url. Se for preciso reenviar ao uCondo,
// a cópia do celular é enviada de volta para o MESMO caminho do Storage — assim o robô
// encontra a foto sem nenhuma mudança — e o banco a protege da limpeza por 30 dias.

const sanitizar = (nome) => String(nome || '').replace(/[^a-z0-9]/gi, '_');
const nomeStorage = (nome) => String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_');

/** "leituras/<id>_<sha>_AptoAP-101_AGUA.jpg" ou URL pública -> caminho no bucket. */
export const caminhoDoFotoUrl = (url) => {
  if (!url) return null;
  const semQuery = String(url).split('?')[0];
  const m = semQuery.match(/fotos_leituras\/(.+)$/);
  const path = m ? m[1] : semQuery;
  try { return decodeURIComponent(path); } catch { return path; }
};

/** Nome do arquivo no celular sem o prefixo de colisão da virada ("3_Apto..." -> "Apto..."). */
export const nomeLocalLimpo = (nome) => String(nome || '').replace(/^\d+_(?=Apto)/, '');

const mesDaLeitura = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  // Mesmo critério do banco: mês no horário de Brasília (UTC-3, sem horário de verão).
  const local = new Date(d.getTime() - 3 * 60 * 60 * 1000);
  return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}`;
};

/**
 * Liga cada foto local à leitura do banco: mesmo condomínio (pelo nome da pasta), mesmo mês e o
 * caminho do Storage terminando em "_<nome do arquivo>". Havendo mais de uma, fica a mais recente.
 */
export const casarFotosComLeituras = ({ fotos, leituras, base, mes }) => {
  const porNome = new Map();
  for (const l of leituras || []) {
    const caminho = caminhoDoFotoUrl(l.foto_url);
    if (!caminho || sanitizar(l.condominio_nome) !== base) continue;
    if (mes && mesDaLeitura(l.data_leitura) !== mes) continue;
    const arquivo = caminho.split('/').pop();
    porNome.set(arquivo, [...(porNome.get(arquivo) || []), { ...l, caminho }]);
  }
  const casadas = [];
  const semLeitura = [];
  for (const foto of fotos) {
    const alvo = `_${nomeStorage(nomeLocalLimpo(foto.name))}`;
    const opcoes = [];
    for (const [arquivo, lista] of porNome) if (arquivo.endsWith(alvo)) opcoes.push(...lista);
    if (opcoes.length === 0) { semLeitura.push(foto.name); continue; }
    opcoes.sort((a, b) => Date.parse(b.data_leitura) - Date.parse(a.data_leitura));
    casadas.push({ foto, leitura: opcoes[0], caminho: opcoes[0].caminho });
  }
  return { casadas, semLeitura };
};

export const criarReenvioNuvem = ({
  buscarLeituras,    // async ({ inicio, fim, condominioNome }) => [{ id, condominio_nome, data_leitura, foto_url }]
                     // (deve paginar; condominioNome é filtro opcional por nome exato, sem diferenciar maiúsculas)
  statusRemovidas,   // async (caminhos) => Set(caminhos removidos da nuvem)
  lerArquivo,        // async (path) => base64
  enviarArquivo,     // async (caminho, base64) => void (upsert no mesmo caminho)
  marcarRestauradas, // async (caminhos) => número marcado
}) => {
  const reenviarLote = async (lote, { onProgresso = null } = {}) => {
    const fotos = lote?.arquivos || [];
    if (!fotos.length) return { reenviadas: 0, jaNaNuvem: 0, semLeitura: [], falhas: [] };

    // Meses envolvidos: o do arquivo (lote da virada) ou o de cada foto (lote atual).
    const grupos = new Map();
    for (const f of fotos) {
      const mes = lote.arquivo ? lote.mesArquivado : (f.mtime ? mesDaLeitura(new Date(f.mtime).toISOString()) : null);
      if (!mes) continue;
      grupos.set(mes, [...(grupos.get(mes) || []), f]);
    }

    const base = lote.base || String(lote.pathFisico || '').replace(/_\d{4}[-_](0[1-9]|1[0-2])_[0-9a-f-_]{36}$/i, '');
    const casadas = [];
    const semLeitura = [];
    for (const [mes, fotosDoMes] of grupos) {
      const [ano, m] = mes.split('-').map(Number);
      // Mês exato no horário de Brasília (00:00 = 03:00 UTC).
      const inicio = new Date(Date.UTC(ano, m - 1, 1, 3)).toISOString();
      const fim = new Date(Date.UTC(ano, m, 1, 3)).toISOString();
      let r = casarFotosComLeituras({
        fotos: fotosDoMes,
        leituras: lote.nome ? await buscarLeituras({ inicio, fim, condominioNome: lote.nome }) : [],
        base, mes,
      });
      // Nome do cartão diferente do cadastro (ex.: sem acento): tenta o mês inteiro, sem filtro de nome.
      if (r.casadas.length === 0) r = casarFotosComLeituras({ fotos: fotosDoMes, leituras: await buscarLeituras({ inicio, fim }), base, mes });
      casadas.push(...r.casadas);
      semLeitura.push(...r.semLeitura);
    }

    const removidas = casadas.length ? await statusRemovidas([...new Set(casadas.map(c => c.caminho))]) : new Set();
    const aEnviar = casadas.filter(c => removidas.has(c.caminho));
    const jaNaNuvem = casadas.length - aEnviar.length;

    const enviados = [];
    const falhas = [];
    let n = 0;
    for (const { foto, caminho } of aEnviar) {
      n++;
      try {
        await enviarArquivo(caminho, await lerArquivo(foto.path));
        enviados.push(caminho);
      } catch (e) {
        falhas.push(`${foto.name}: ${e?.message || e}`);
      }
      try { onProgresso?.({ feitas: n, total: aEnviar.length }); } catch {}
    }
    if (enviados.length) await marcarRestauradas(enviados);
    return { reenviadas: enviados.length, jaNaNuvem, semLeitura, falhas };
  };

  return { reenviarLote };
};
