import test from 'node:test';
import assert from 'node:assert/strict';
import { criarLimpezaFotos, sha256DeBase64, mesAnteriorDe } from '../src/services/limpezaFotosCore.js';

// Formato real da virada: mês e uuid com hífen (só o nome passa por sanitizeName).
const UUID = '3f2a9c1e-4b5d-4c6e-9f00-1a2b3c4d5e6f';
const b64 = (txt) => Buffer.from(txt).toString('base64');

const criarFs = (arquivosIniciais) => {
  const fs = new Map(Object.entries(arquivosIniciais)); // path -> base64
  const filhos = (dir) => {
    const nomes = new Map();
    for (const p of fs.keys()) {
      if (!p.startsWith(`${dir}/`)) continue;
      const resto = p.slice(dir.length + 1).split('/');
      nomes.set(resto[0], resto.length > 1 ? 'directory' : 'file');
    }
    return nomes;
  };
  const api = {
    fs,
    removidos: [],
    async readdir({ path }) {
      const n = filhos(path);
      if (n.size === 0 && !api.dirs.has(path)) throw new Error('does not exist');
      return { files: [...n].map(([name, type]) => ({ name, type, size: type === 'file' ? Buffer.from(fs.get(`${path}/${name}`), 'base64').length : undefined })) };
    },
    async stat({ path }) {
      if (!fs.has(path)) throw new Error('does not exist');
      return { size: Buffer.from(fs.get(path), 'base64').length };
    },
    async readFile({ path }) {
      if (!fs.has(path)) throw new Error('does not exist');
      return { data: fs.get(path) };
    },
    async deleteFile({ path }) { fs.delete(path); api.removidos.push(path); },
    async rmdir({ path }) { api.dirs.delete(path); api.removidos.push(`${path}/`); },
    dirs: new Set(['Backups']),
  };
  return api;
};

const criarStorage = (dados = {}) => {
  const m = new Map(Object.entries(dados));
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

const AGORA = new Date(2026, 11, 4, 11, 0).getTime(); // 04/12/2026

const montar = async ({ arquivos, storage = criarStorage(), nuvem = [], storageExiste = null, nuvemFalha = false }) => {
  const fs = criarFs(arquivos);
  const svc = criarLimpezaFotos({
    arquivos: fs,
    directory: 'DATA',
    storage,
    chavesFilas: ['fila_sync_auto'],
    consultarNuvem: async () => { if (nuvemFalha) throw new Error('Failed to fetch'); return nuvem; },
    confirmarStorage: async (paths) => new Set(storageExiste ?? paths),
    agora: () => AGORA,
  });
  return { fs, svc, storage };
};

const urlDe = async (conteudo, nome = 'Apto101_AGUA.jpg') =>
  `https://x.supabase.co/storage/v1/object/public/fotos_leituras/leituras/abc_${await sha256DeBase64(b64(conteudo))}_${nome}`;

test('mês anterior', () => {
  assert.equal(mesAnteriorDe(AGORA), '2026-11');
  assert.equal(mesAnteriorDe(new Date(2026, 0, 31).getTime()), '2025-12');
});

test('apaga arquivo de mês antigo confirmado na nuvem; mantém o mês passado', async () => {
  const { svc, fs } = await montar({
    arquivos: {
      [`Backups/Classic_2026-10_${UUID}/Apto101_AGUA.jpg`]: b64('out'),
      [`Backups/Classic_2026-11_${UUID}/Apto101_AGUA.jpg`]: b64('nov'),
    },
    nuvem: [await urlDe('out'), await urlDe('nov')],
  });
  const a = await svc.analisar();
  assert.deepEqual(a.candidatos.map(c => c.path), [`Backups/Classic_2026-10_${UUID}/Apto101_AGUA.jpg`]);
  const r = await svc.liberar(a.candidatos);
  assert.equal(r.apagadas, 1);
  assert.ok(fs.fs.has(`Backups/Classic_2026-11_${UUID}/Apto101_AGUA.jpg`));
});

test('não apaga se o conteúdo não está na nuvem, ou o Storage não confirma', async () => {
  const arquivos = { [`Backups/Classic_2026-09_${UUID}/Apto101_AGUA.jpg`]: b64('set') };
  let { svc } = await montar({ arquivos, nuvem: [await urlDe('outro conteudo')] });
  assert.equal((await svc.analisar()).candidatos.length, 0);
  ({ svc } = await montar({ arquivos, nuvem: [await urlDe('set')], storageExiste: [] }));
  assert.equal((await svc.analisar()).candidatos.length, 0);
});

test('sem internet: nada é apagado e a automática não marca como feita', async () => {
  const { svc, storage } = await montar({
    arquivos: { [`Backups/Classic_2026-09_${UUID}/Apto101_AGUA.jpg`]: b64('set') },
    nuvemFalha: true,
  });
  const a = await svc.analisar();
  assert.equal(a.nuvemIndisponivel, true);
  assert.equal(a.candidatos.length, 0);
  assert.equal(await svc.limpezaAutomatica(), null);
  assert.equal(storage.getItem('limpeza_fotos_ultima'), null);
});

test('foto na fila pendente nunca sai, mesmo arquivada e na nuvem', async () => {
  const storage = criarStorage({
    fila_sync_auto: JSON.stringify([{ condominio_nome: 'Classic', fileName: 'Apto101_AGUA.jpg', photoPath: 'Backups/Classic/Apto101_AGUA.jpg' }]),
  });
  const { svc } = await montar({
    arquivos: { [`Backups/Classic_2026-09_${UUID}/Apto101_AGUA.jpg`]: b64('set') },
    storage,
    nuvem: [await urlDe('set')],
  });
  const a = await svc.analisar();
  assert.equal(a.candidatos.length, 0);
  assert.equal(a.protegidas, 1);
});

test('fila ilegível aborta a limpeza', async () => {
  const { svc } = await montar({
    arquivos: { [`Backups/Classic_2026-09_${UUID}/Apto101_AGUA.jpg`]: b64('set') },
    storage: criarStorage({ fila_sync_auto: '{quebrado' }),
    nuvem: [await urlDe('set')],
  });
  await assert.rejects(svc.analisar());
});

test('duplicada da virada sai do lote atual; foto do ciclo ativo fica', async () => {
  const storage = criarStorage({ 'foto_path_c1_102_agua': 'Backups/Classic/Apto102_AGUA.jpg' });
  const { svc, fs } = await montar({
    arquivos: {
      'Backups/Classic/Apto101_AGUA.jpg': b64('nov101'),
      'Backups/Classic/Apto102_AGUA.jpg': b64('nov102'),
      'Backups/Classic/Apto103_AGUA.jpg': b64('dez103'),
      [`Backups/Classic_2026-11_${UUID}/Apto101_AGUA.jpg`]: b64('nov101'),
      [`Backups/Classic_2026-11_${UUID}/Apto102_AGUA.jpg`]: b64('nov102'),
      [`Backups/Classic_2026-11_${UUID}/Apto103_AGUA.jpg`]: b64('nov103'),
    },
    storage,
  });
  const a = await svc.analisar();
  assert.deepEqual(a.candidatos.map(c => [c.path, c.motivo]), [['Backups/Classic/Apto101_AGUA.jpg', 'duplicada']]);
  await svc.liberar(a.candidatos);
  assert.ok(!fs.fs.has('Backups/Classic/Apto101_AGUA.jpg'));
  assert.ok(fs.fs.has(`Backups/Classic_2026-11_${UUID}/Apto101_AGUA.jpg`));
});

test('se a foto foi substituída entre a análise e a confirmação, ela fica', async () => {
  const { svc, fs } = await montar({
    arquivos: {
      'Backups/Classic/Apto101_AGUA.jpg': b64('nov101'),
      [`Backups/Classic_2026-11_${UUID}/Apto101_AGUA.jpg`]: b64('nov101'),
    },
  });
  const a = await svc.analisar();
  fs.fs.set('Backups/Classic/Apto101_AGUA.jpg', b64('dez101'));
  const r = await svc.liberar(a.candidatos);
  assert.equal(r.apagadas, 0);
  assert.equal(r.ignoradas, 1);
});

test('automática roda no máximo 1x por dia e não mexe em duplicadas', async () => {
  const { svc, storage, fs } = await montar({
    arquivos: {
      'Backups/Classic/Apto101_AGUA.jpg': b64('nov101'),
      [`Backups/Classic_2026-11_${UUID}/Apto101_AGUA.jpg`]: b64('nov101'),
    },
  });
  const r = await svc.limpezaAutomatica();
  assert.equal(r.apagadas, 0);
  assert.ok(fs.fs.has('Backups/Classic/Apto101_AGUA.jpg'));
  assert.ok(storage.getItem('limpeza_fotos_ultima'));
  assert.equal(await svc.limpezaAutomatica(), null);
});

test('usa chaves() da conta ativa (armazenamentoOffline) para proteger o ciclo', async () => {
  const base = criarStorage({ 'foto_path_c1_101_agua': 'Backups/Classic/Apto101_AGUA.jpg' });
  const porConta = { ...base, chaves: () => ['foto_path_c1_101_agua'], getItem: base.getItem, setItem: base.setItem, get length() { throw new Error('não deve iterar o localStorage bruto'); } };
  const { svc } = await montar({
    arquivos: {
      'Backups/Classic/Apto101_AGUA.jpg': b64('nov101'),
      [`Backups/Classic_2026-11_${UUID}/Apto101_AGUA.jpg`]: b64('nov101'),
    },
    storage: porConta,
  });
  const a = await svc.analisar();
  assert.equal(a.candidatos.length, 0);
  assert.equal(a.protegidas, 1);
});

test('foto antiga sem hash no caminho é confirmada por tamanho + MD5 do Storage', async () => {
  const { createHash } = await import('node:crypto');
  const { md5DeBytes } = await import('../src/services/md5.js');
  const { bytesDeBase64 } = await import('../src/services/limpezaFotosCore.js');
  const conteudo = 'foto de outubro';
  const md5Real = createHash('md5').update(conteudo).digest('hex');
  const caminho = 'leituras/7a31c4fb-2cb8-4f6e-b4a2-92896178a273_Apto101_AGUA.jpg';
  const montarLegado = (objetos) => {
    const fs = criarFs({ [`Backups/Classic_2026-10_${UUID}/Apto101_AGUA.jpg`]: b64(conteudo) });
    return criarLimpezaFotos({
      arquivos: fs, directory: 'DATA', storage: criarStorage(), chavesFilas: ['fila_sync_auto'],
      consultarNuvem: async () => [`https://x.supabase.co/storage/v1/object/public/fotos_leituras/${caminho}`],
      confirmarStorage: async (paths) => new Set(paths),
      listarObjetosLegados: async () => objetos,
      md5: (base64) => md5DeBytes(bytesDeBase64(base64)),
      agora: () => AGORA,
    });
  };
  const ok = await montarLegado([{ path: caminho, size: Buffer.byteLength(conteudo), md5: `"${md5Real}"` }]).analisar();
  assert.equal(ok.candidatos.length, 1);
  assert.equal(ok.candidatos[0].remoto, caminho);
  // MD5 diferente, tamanho diferente ou objeto não registrado em leituras_detalhes: fica.
  assert.equal((await montarLegado([{ path: caminho, size: Buffer.byteLength(conteudo), md5: `"${'0'.repeat(32)}"` }]).analisar()).candidatos.length, 0);
  assert.equal((await montarLegado([{ path: caminho, size: 1, md5: `"${md5Real}"` }]).analisar()).candidatos.length, 0);
  const naoRegistrado = await montarLegado([{ path: 'leituras/outro.jpg', size: Buffer.byteLength(conteudo), md5: `"${md5Real}"` }]).analisar();
  assert.equal(naoRegistrado.candidatos.length, 0);
  assert.equal(naoRegistrado.antigasNoAparelho, 1);
});

test('lê cada foto uma vez só (SHA + MD5 juntos) e informa o progresso', async () => {
  const { md5DeBytes } = await import('../src/services/md5.js');
  const { bytesDeBase64 } = await import('../src/services/limpezaFotosCore.js');
  const arquivos = {};
  for (let i = 1; i <= 25; i++) arquivos[`Backups/Classic_2026-09_${UUID}/Apto${i}_AGUA.jpg`] = b64(`foto ${i}`);
  const fs = criarFs(arquivos);
  let leituras = 0;
  const readFileOriginal = fs.readFile;
  fs.readFile = async (args) => { leituras++; return readFileOriginal(args); };
  const progresso = [];
  const svc = criarLimpezaFotos({
    arquivos: fs, directory: 'DATA', storage: criarStorage(), chavesFilas: ['fila_sync_auto'],
    consultarNuvem: async () => ['https://x/fotos_leituras/leituras/sem-hash.jpg'],
    confirmarStorage: async (paths) => new Set(paths),
    listarObjetosLegados: async () => [{ path: 'leituras/sem-hash.jpg', size: 1, md5: `"${'a'.repeat(32)}"` }],
    md5: (base64) => md5DeBytes(bytesDeBase64(base64)),
    agora: () => AGORA,
  });
  await svc.analisar({ onProgresso: (p) => progresso.push(p) });
  assert.equal(leituras, 25);
  assert.deepEqual(progresso.at(-1), { feitas: 25, total: 25 });
});

test('regra uCondo: apaga a cópia do celular 60 dias depois da confirmação, nunca antes', async () => {
  const fs = criarFs({
    [`Backups/Solar_da_Pedra_2026-10_${UUID}/Apto101_AGUA.jpg`]: b64('out agua'),
    [`Backups/Solar_da_Pedra_2026-10_${UUID}/Apto101_GAS.jpg`]: b64('out gas'),
    [`Backups/Dona_Cacilda_2026-11_${UUID}/AptoAP-101_GAS.jpg`]: b64('nov gas'),
  });
  const montar = (envios) => criarLimpezaFotos({
    arquivos: fs, directory: 'DATA', storage: criarStorage(), chavesFilas: ['fila_sync_auto'],
    consultarNuvem: async () => [], confirmarStorage: async () => new Set(),
    consultarEnviosUcondo: async () => envios,
    agora: () => AGORA,
  });
  const dias = (n) => new Date(AGORA - n * 86400000).toISOString();
  // Água confirmada há 61 dias; Gás há 30 dias; Dona Cacilda sem confirmação.
  const a = await montar([
    { condominio_nome: 'Solar da Pedra', servico: 'AGUA', mes: '2026-10', confirmado_em: dias(61) },
    { condominio_nome: 'Solar da Pedra', servico: 'GAS', mes: '2026-10', confirmado_em: dias(30) },
  ]).analisar();
  assert.deepEqual(a.candidatos.map(c => [c.nome, c.motivo]), [['Apto101_AGUA.jpg', 'ucondo']]);
  assert.equal(a.porMotivo.ucondo.fotos, 1);
  const r = await montar([]).liberar(a.candidatos);
  assert.equal(r.apagadas, 1);
  assert.ok(fs.fs.has(`Backups/Solar_da_Pedra_2026-10_${UUID}/Apto101_GAS.jpg`));
  assert.ok(fs.fs.has(`Backups/Dona_Cacilda_2026-11_${UUID}/AptoAP-101_GAS.jpg`));
});

test('regra uCondo: foto pendente fica e sem internet nada sai', async () => {
  const arquivos = { [`Backups/Selenita_2026-09_${UUID}/AptoAPTO-101_AGUA.jpg`]: b64('set') };
  const envios = [{ condominio_nome: 'Selenita', servico: 'AGUA', mes: '2026-09', confirmado_em: new Date(AGORA - 90 * 86400000).toISOString() }];
  const pendente = criarStorage({ fila_sync_auto: JSON.stringify([{ condominio_nome: 'Selenita', fileName: 'AptoAPTO-101_AGUA.jpg' }]) });
  const svc = (storage, consultar) => criarLimpezaFotos({
    arquivos: criarFs(arquivos), directory: 'DATA', storage, chavesFilas: ['fila_sync_auto'],
    consultarNuvem: async () => [], confirmarStorage: async () => new Set(), consultarEnviosUcondo: consultar, agora: () => AGORA,
  });
  assert.equal((await svc(pendente, async () => envios).analisar()).candidatos.length, 0);
  const off = await svc(criarStorage(), async () => { throw new Error('Failed to fetch'); }).analisar();
  assert.equal(off.candidatos.length, 0);
  assert.equal(off.nuvemIndisponivel, true);
});

test('ciclo atual em andamento não prende a cópia antiga do mesmo apartamento (caso São Bento)', async () => {
  const { mensagemNadaParaLiberar } = await import('../src/services/limpezaFotosCore.js');
  // Dezembro em andamento: o app guarda foto_path do lote atual com o MESMO nome da cópia de outubro.
  const storage = criarStorage({ 'foto_path_c9_A101_agua': 'Backups/S_o_Bento/AptoA-101_AGUA.jpg' });
  const fs = criarFs({
    'Backups/S_o_Bento/AptoA-101_AGUA.jpg': b64('dezembro'),
    [`Backups/S_o_Bento_2026-10_${UUID}/AptoA-101_AGUA.jpg`]: b64('outubro'),
    [`Backups/Aquarela_2026-10_${UUID}/AptoA-101_GAS.jpg`]: b64('outubro aquarela'),
  });
  const dias = (n) => new Date(AGORA - n * 86400000).toISOString();
  const svc = criarLimpezaFotos({
    arquivos: fs, directory: 'DATA', storage, chavesFilas: ['fila_sync_auto'],
    consultarNuvem: async () => [], confirmarStorage: async () => new Set(),
    consultarEnviosUcondo: async () => [
      { condominio_nome: 'São Bento', servico: 'AGUA', mes: '2026-10', confirmado_em: dias(61) },
      { condominio_nome: 'Aquarela', servico: 'GAS', mes: '2026-10', confirmado_em: dias(58) },
    ],
    agora: () => AGORA,
  });
  const a = await svc.analisar();
  assert.deepEqual(a.candidatos.map(c => c.path), [`Backups/S_o_Bento_2026-10_${UUID}/AptoA-101_AGUA.jpg`]);
  assert.equal(a.protegidas, 0);
  assert.equal(a.ucondo.aguardando, 1);
  // A foto do mês atual (exata do foto_path) continua intocável.
  await svc.liberar(a.candidatos);
  assert.ok(fs.fs.has('Backups/S_o_Bento/AptoA-101_AGUA.jpg'));
  const msg = mensagemNadaParaLiberar({ ...a, candidatos: [] });
  assert.match(msg, /1 já foram enviadas ao uCondo e ficam 60 dias/);
  assert.match(msg, /a partir de 06\/12/);
});
