import { sincronizarNomePlanilhaUcondo } from './ucondoNomeService';
import { supabase, criarClienteParaToken } from './supabase';
import { salvarLeituraOffline, sincronizarFilaEmBackground, readFilaSync } from './syncService';
import { exigirContaOffline } from './offlineQueueStorage';
import { temConexaoInternetUtil } from './networkQualityService';
import { lerEnvios, gravarEnvios, contarSincronizadas } from './ucondoTransferModel';

const avisar = () => window.dispatchEvent(new CustomEvent('envios_ucondo_atualizados'));
let processando = false;

// Condomínio compartilhado pela equipe: o envio é registrado na conta gestora,
// que é a conta ligada ao AutoFast e ao uCondo.
const RPC_ENVIO_PROPRIO = 'solicitar_transferencia_ucondo';
const RPC_ENVIO_EQUIPE = 'equipe_solicitar_transferencia_ucondo';

export const registrarEnvioUcondo = ({ userId, condominioId, nome, periodo, servicos, itens, compartilhado = false }) => {
  exigirContaOffline(userId);
  if (!condominioId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo) || !itens.length || !servicos.length
    || servicos.some(s => !['AGUA', 'GAS', 'ENERGIA'].includes(s))) throw new Error('Confira o condomínio, mês e serviços.');
  if (itens.some(i => i.leiturista_id !== userId || i.condominio_id !== condominioId || i.mes_referencia !== periodo
    || i.condominio_nome !== nome || !servicos.includes(i.servico) || !i.unidade_id
    || (!i.photoPath && !(i.sem_medidor === true && i.leitura_atual === 0)) || !i.db_id || !Number.isFinite(i.leitura_atual))) throw new Error('Todas as leituras e fotos deste condomínio e mês precisam estar salvas no aparelho.');
  const fila = lerEnvios(userId);
  const existente = fila.find(p => p.condominioId === condominioId && p.periodo === periodo && !p.serverId && !p.erro);
  if (existente) {
    // Pedidos guardados antes desta versão não sabiam se o condomínio era da equipe.
    if (existente.compartilhado === undefined) {
      const atualizado = { ...existente, compartilhado: compartilhado === true };
      gravarEnvios(userId, fila.map(p => p.id === existente.id ? atualizado : p));
      avisar();
      return atualizado;
    }
    return existente;
  }
  const pedido = { id: crypto.randomUUID(), userId, condominioId, nome, periodo, servicos, itens,
    compartilhado: compartilhado === true, preparadas: false, sincronizadas: 0, createdAt: new Date().toISOString() };
  gravarEnvios(userId, [...fila, pedido]);
  avisar();
  return pedido;
};

const contexto = async userId => {
  const { data, error } = await supabase.auth.getSession();
  if (error || data?.session?.user?.id !== userId) throw new Error('Entre novamente na sua conta.');
  const assertActive = () => exigirContaOffline(userId);
  assertActive();
  return { client: criarClienteParaToken(data.session.access_token, assertActive), assertActive };
};
const atualizar = (userId, id, patch) => {
  exigirContaOffline(userId);
  gravarEnvios(userId, lerEnvios(userId).map(p => p.id === id ? { ...p, ...patch } : p));
  avisar();
};

// Runs independently of the photo modal. Closing that screen never cancels a
// request accepted by AWS, nor clears the local pending photos.
export const processarEnviosUcondo = async userId => {
  if (processando) return;
  processando = true;
  try {
    if (!(await temConexaoInternetUtil())) return;
    const { client, assertActive } = await contexto(userId);
    for (const pedido of lerEnvios(userId).filter(p => !p.serverId && !p.erro)) {
      assertActive();
      // O nome oficial do uCondo pertence ao cadastro da conta gestora.
      if (pedido.compartilhado !== true) await sincronizarNomePlanilhaUcondo(pedido.condominioId, null, client);
      if (!pedido.preparadas) {
        let preparadas = true;
        for (const item of pedido.itens) {
          assertActive();
          if (!(await salvarLeituraOffline(item, null, item.fileName))) { preparadas = false; break; }
        }
        if (!preparadas) {
          atualizar(userId, pedido.id, { erro: 'Não foi possível preparar as leituras deste condomínio. Elas permanecem guardadas no aparelho; confira o mês e tente novamente.' });
          continue;
        }
        atualizar(userId, pedido.id, { preparadas: true });
      }
      // The existing background uploader retains ownership and durable retries.
      void sincronizarFilaEmBackground().catch(() => {});
      const registros = [];
      for (let inicio = 0; inicio < pedido.itens.length; inicio += 100) {
        const { data, error } = await client.from('leituras_detalhes')
          .select('id,leiturista_id,unidade_id,servico,condominio_nome,leitura_atual,foto_url')
          .eq('leiturista_id', userId).in('id', pedido.itens.slice(inicio, inicio + 100).map(i => i.db_id));
        assertActive();
        if (error) throw error;
        registros.push(...(data || []));
      }
      // A previous photo URL is not proof that this capture finished uploading.
      // Only the uploader's confirmed removal of the exact pending item permits
      // the AWS request; edits/uploads in other condos have different IDs.
      const pendentes = new Set(readFilaSync().map(item => item.db_id));
      const sincronizadas = contarSincronizadas(pedido.itens, registros.filter(row => !pendentes.has(row.id)));
      atualizar(userId, pedido.id, { sincronizadas });
      if (sincronizadas !== pedido.itens.length) continue;
      const argumentos = {
        p_condominio_id: pedido.condominioId, p_periodo: pedido.periodo,
        p_servicos: pedido.servicos, p_leituras_ids: pedido.itens.map(i => i.db_id),
      };
      let resposta = await client.rpc(pedido.compartilhado === true ? RPC_ENVIO_EQUIPE : RPC_ENVIO_PROPRIO, argumentos);
      assertActive();
      // Pedido antigo sem a marcação: o servidor recusa o envio próprio de um
      // condomínio da equipe, então ele segue pela conta gestora.
      if (resposta.error?.code === '42501' && pedido.compartilhado === undefined) {
        resposta = await client.rpc(RPC_ENVIO_EQUIPE, argumentos);
        assertActive();
        if (!resposta.error) atualizar(userId, pedido.id, { compartilhado: true });
      }
      if (resposta.error) {
        if (['22023','42501'].includes(resposta.error.code)) {
          atualizar(userId, pedido.id, { erro: resposta.error.message });
          continue;
        }
        throw resposta.error;
      }
      const remoto = Array.isArray(resposta.data) ? resposta.data[0] : resposta.data;
      if (!remoto?.id) throw new Error('O servidor ainda não confirmou o recebimento.');
      atualizar(userId, pedido.id, { serverId: remoto.id, recebidaEm: new Date().toISOString() });
    }
  } finally { processando = false; }
};

const COLUNAS_PEDIDO = 'id,user_id,solicitado_por,condominio_id,condominio_nome,periodo,servicos,total_leituras,status,solicitacao_id,trabalhos_ids,mensagem,created_at';
const COLUNAS_TRABALHO = 'id,user_id,servico,status,total_unidades,erros,pendencias,heartbeat_at,iniciado_em,finalizado_em,periodo,periodo_coleta,erro_mensagem,resultado_mensagem';
const TAMANHO_PAGINA = 25;

const lista = resposta => Array.isArray(resposta.data) ? resposta.data : [];
const dadosObrigatorios = resposta => {
  if (resposta.error) throw resposta.error;
  return lista(resposta);
};

const consultarEmGrupos = async (ids, consultar, converter = dadosObrigatorios) => {
  const valores = [...new Set(ids.filter(Boolean))];
  const linhas = [];
  for (let i = 0; i < valores.length; i += 100) {
    linhas.push(...converter(await consultar(valores.slice(i, i + 100))));
  }
  return linhas;
};

const consultarDiagnosticos = resposta => resposta.error?.code === 'PGRST202' ? [] : dadosObrigatorios(resposta);

const carregarDetalhes = async (client, pedidos) => {
  const [trabalhos, lotes, continuaveis, confirmacoes, sugestoesMes] = await Promise.all([
    consultarEmGrupos(pedidos.flatMap(p => p.trabalhos_ids || []),
      ids => client.from('automacoes_fila').select(COLUNAS_TRABALHO).in('id', ids)),
    consultarEmGrupos(pedidos.map(p => p.solicitacao_id),
      ids => client.from('solicitacoes_lote').select('id,status,destino_execucao').in('id', ids)),
    consultarEmGrupos(pedidos.filter(p => p.status === 'despachada' && p.solicitacao_id).map(p => p.id),
      ids => client.rpc('envios_ucondo_continuaveis', { p_transferencia_ids: ids }), lista),
    consultarEmGrupos(pedidos.map(p => p.id),
      ids => client.rpc('confirmacoes_envios_ucondo_v2', { p_transferencia_ids: ids })),
    consultarEmGrupos(pedidos.map(p => p.id),
      ids => client.from('ucondo_sugestoes_mes').select('id,transferencia_id,periodo_lancado,periodo_sugerido')
        .in('transferencia_id', ids).eq('status', 'pendente'), lista),
  ]);
  const substituicoes = await consultarEmGrupos(
    pedidos.filter(p => p.status === 'despachada' && p.solicitacao_id).map(p => p.id),
    ids => client.rpc('substituicoes_pendentes_app_ucondo', { p_transferencia_ids: ids }),
    resposta => resposta.error?.code === 'PGRST202' ? [] : dadosObrigatorios(resposta)
  );
  const diagnosticos = await consultarEmGrupos(pedidos.map(p => p.id),
    ids => client.rpc('central_diagnosticos_ucondo', { p_ids: ids }), consultarDiagnosticos);
  return { pedidos, trabalhos, lotes, continuaveis, confirmacoes, sugestoesMes, diagnosticos, substituicoes };
};

export const responderSubstituicaoUcondo = async (userId, pedido, aceitar) => {
  const { client, assertActive } = await contexto(userId);
  const resposta = await client.rpc('responder_substituicao_app_ucondo', {
    p_transferencia_id: pedido.transferencia_id,
    p_trabalho_id: pedido.trabalho_id,
    p_criado_em: pedido.criado_em,
    p_aceitar: aceitar,
  });
  assertActive();
  if (resposta.error) throw resposta.error;
};

const carregarPagina = async (client, cursor) => {
  let consulta = client.from('transferencias_ucondo').select(COLUNAS_PEDIDO)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(TAMANHO_PAGINA + 1);
  if (cursor) consulta = consulta.or(
    'created_at.lt.' + cursor.created_at + ',and(created_at.eq.' + cursor.created_at + ',id.lt.' + cursor.id + ')'
  );
  const linhas = dadosObrigatorios(await consulta);
  const pagina = linhas.slice(0, TAMANHO_PAGINA);
  const ultimo = pagina.at(-1);
  return { pagina, cursor: linhas.length > TAMANHO_PAGINA ? { id: ultimo.id, created_at: ultimo.created_at } : null };
};

export const consultarEnviosUcondo = async (userId, { cursor, transferenciasExtras = [] } = {}) => {
  const { client, assertActive } = await contexto(userId);
  const [{ pagina, cursor: proximaPagina }, central, pessoas] = await Promise.all([
    carregarPagina(client, cursor),
    cursor ? { data: null } : client.rpc('central_envios_ucondo'),
    cursor ? { data: [] } : client.rpc('equipe_pessoas'),
  ]);
  if (central.error && central.error.code !== 'PGRST202') throw central.error;
  const idsDaPagina = new Set(pagina.map(p => p.id));
  const outrosIds = [...(central.data?.ativos || []), ...transferenciasExtras].filter(id => !idsDaPagina.has(id));
  const outros = await consultarEmGrupos(outrosIds,
    ids => client.from('transferencias_ucondo').select(COLUNAS_PEDIDO).in('id', ids));
  const detalhes = await carregarDetalhes(client, [...pagina, ...outros]);
  assertActive();
  return { ...detalhes, cursor: proximaPagina, servidor: central.data?.servidor || null, pessoas: lista(pessoas) };
};
