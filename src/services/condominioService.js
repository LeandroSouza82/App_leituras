import { supabase } from './supabase';
import { getCurrentMonthKey } from '../utils/mesLeituras';
import { mesesAdianteDoCampo } from '../utils/mesUcondo.js';
import { mapaDePessoas, nomeDeQuemConcluiu } from '../utils/autoriaEquipe';

// Extrai o primeiro número de um texto de dia (ex: "7 a 10" → 7, "Variado" → null)
const extrairNumeroDia = (diaTexto) => {
  if (!diaTexto) return null;
  const numeroString = String(diaTexto).match(/\d+/)?.[0];
  return numeroString ? Number.parseInt(numeroString, 10) : null;
};

const requireSupabase = () => {
  if (!supabase) {
    throw new Error('Supabase não está configurado. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.');
  }
  return supabase;
};

const getAuthenticatedUserId = async () => {
  const client = requireSupabase();
  const { data, error } = await client.auth.getSession();

  if (error) {
    throw new Error(`Não foi possível validar a sessão: ${error.message}`);
  }

  if (!data.session?.user) {
    throw new Error('É necessário estar autenticado para acessar os condomínios.');
  }

  return data.session.user.id;
};

const toDatabaseCondominio = (data, userId) => ({
  ...(userId ? { user_id: userId } : {}),
  nome: String(data.nome || '').trim(),
  ...(data.nome_ucondo ? { nome_ucondo: String(data.nome_ucondo).trim() } : {}),
  tipo_leitura: data.tipoLeitura || 'Água e Gás',
  dia_leitura: String(data.diaLeitura || '').trim(),
  apartamentos: Number(data.apartamentos),
  valor: Number(data.valor),
  endereco: data.endereco?.trim() || null,
  instrucoes_acesso: data.instrucoesAcesso?.trim() || null,
  telefone_sindico: data.contatoSindico?.trim() || null,
});

const toApplicationCondominio = (row, mesReferencia = getCurrentMonthKey(), compartilhado = false, autoria = null) => {
  const leituraDoMes = (row.leituras || []).find((leitura) => leitura.mes_referencia === mesReferencia);

  return {
    id: row.id,
    administradorId: row.user_id,
    compartilhado,
    nome: row.nome,
    nome_ucondo: row.nome_ucondo || null,
    lancaAdiantadoUcondo: Number(row.ucondo_meses_adiante) === 1,
    data: row.created_at || new Date().toISOString(),
    apartamentos: Number(row.apartamentos || 0),
    valor: compartilhado && row.valor == null ? null : Number(row.valor || 0),
    diaLeitura: String(row.dia_leitura || '').trim(),
    tipoLeitura: row.tipo_leitura || 'Água e Gás',
    endereco: row.endereco || '',
    instrucoesAcesso: row.instrucoes_acesso || '',
    contatoSindico: row.telefone_sindico || '',
    latitude: row.latitude == null ? null : Number(row.latitude),
    longitude: row.longitude == null ? null : Number(row.longitude),
    completo: Boolean(leituraDoMes?.concluido),
    conclusaoPendente: Boolean(leituraDoMes?.solicitada && !leituraDoMes?.concluido),
    concluidoPorNome: autoria ? nomeDeQuemConcluiu(leituraDoMes, autoria.userId, autoria.nomes) : null,
    mesReferencia,
  };
};

const throwDatabaseError = (action, error) => {
  throw new Error(`${action}: ${error?.message || 'erro desconhecido'}`);
};

export const buscarCondominios = async (mesReferencia = getCurrentMonthKey()) => {
  try {
    const client = requireSupabase();
    const userId = await getAuthenticatedUserId();
    const [proprios, resultadoEquipe, pessoas, conclusoes] = await Promise.all([
      client.from('condominios').select('*, leituras(*)').eq('user_id', userId),
      client.rpc('equipe_listar_condominios_compartilhados', { p_mes: mesReferencia }),
      // Nomes para "Concluído por ...". Sem a RPC (servidor antigo) os cards seguem sem o nome.
      Promise.resolve().then(() => client.rpc('equipe_pessoas')).catch(() => ({ data: [] })),
      client.rpc('equipe_conclusoes_ucondo', { p_mes: mesReferencia }),
    ]);
    const autoria = { userId, nomes: mapaDePessoas(pessoas?.error ? [] : pessoas?.data) };

    if (proprios.error) {
      throwDatabaseError('Não foi possível buscar os condomínios', proprios.error);
    }

    // Compatível com a instalação do APK antes da atualização do Supabase.
    const equipe = resultadoEquipe.error?.code === 'PGRST202'
      ? await client.from('condominios')
        .select('id,user_id,nome,nome_ucondo,created_at,apartamentos,dia_leitura,tipo_leitura,endereco,instrucoes_acesso,telefone_sindico,latitude,longitude,leituras(mes_referencia,concluido)')
        .neq('user_id', userId)
      : resultadoEquipe;
    if (equipe.error) throwDatabaseError('Não foi possível buscar os condomínios da equipe', equipe.error);

    if (conclusoes.error && conclusoes.error.code !== 'PGRST202') {
      throwDatabaseError('Não foi possível confirmar o estado do mês', conclusoes.error);
    }
    const statusPorId = new Map((conclusoes.data || []).map(item => [item.condominio_id, item]));
    const converter = (row, compartilhado) => {
      const confirmado = statusPorId.get(row.id);
      const comStatus = confirmado ? { ...row, leituras: [{ ...confirmado, mes_referencia: mesReferencia }] } : row;
      return toApplicationCondominio(comStatus, mesReferencia, compartilhado, autoria);
    };
    const condominios = [
      ...(proprios.data || []).map(row => converter(row, false)),
      ...(equipe.data || []).map(row => converter(row, true)),
    ];

    // Ordena por dia_leitura em JavaScript (seguro para strings e valores "Variado")
    return condominios.sort((a, b) => {
      const diaA = extrairNumeroDia(a.diaLeitura) || Infinity;
      const diaB = extrairNumeroDia(b.diaLeitura) || Infinity;
      return diaA - diaB;
    });
  } catch (error) {
    throw error instanceof Error ? error : new Error('Não foi possível buscar os condomínios.');
  }
};

const salvarValorCompartilhado = async (condominioId, valor) => {
  const client = requireSupabase();
  const { data, error } = await client.rpc('equipe_salvar_valor_individual', {
    p_condominio_id: condominioId,
    p_valor: valor,
  });
  if (error) throwDatabaseError('Não foi possível salvar seu valor', error);
  return Number(data);
};

export const salvarCondominio = async (condominioData) => {
  try {
    const client = requireSupabase();
    const userId = await getAuthenticatedUserId();
    if (condominioData.conviteEquipe) {
      const { data, error } = await client.rpc('equipe_cadastrar_condominio', {
        p_id: condominioData.idCadastroEquipe,
        p_convite: condominioData.conviteEquipe,
        p_cadastro: { ...toDatabaseCondominio(condominioData), ...condominioData.planilhaEquipe },
      });
      if (error || !data?.id) throwDatabaseError('Não foi possível cadastrar o condomínio na equipe', error);
      return toApplicationCondominio(data, getCurrentMonthKey(), true);
    }
    const { data, error } = await client
      .from('condominios')
      .insert(toDatabaseCondominio(condominioData, userId))
      .select('*, leituras(*)')
      .single();

    if (error) {
      throwDatabaseError('Não foi possível salvar o condomínio', error);
    }

    const mesReferencia = getCurrentMonthKey();
    const { error: leituraError } = await client.from('leituras').insert({
      condominio_id: data.id,
      user_id: userId,
      mes_referencia: mesReferencia,
      concluido: false,
    });

    if (leituraError) {
      await client.from('condominios').delete().eq('id', data.id);
      throwDatabaseError('Não foi possível criar a leitura do mês', leituraError);
    }

    return toApplicationCondominio({ ...data, leituras: [] }, mesReferencia);
  } catch (error) {
    throw error instanceof Error ? error : new Error('Não foi possível salvar o condomínio.');
  }
};

export const atualizarCondominio = async (id, condominioData, { compartilhado = false } = {}) => {
  if (compartilhado && Object.keys(condominioData).length === 1 && Object.hasOwn(condominioData, 'valor')) {
    return { valor: await salvarValorCompartilhado(id, condominioData.valor) };
  }
  try {
    const client = requireSupabase();
    // Constrói um payload seguro com apenas os campos fornecidos e válidos
    const payload = {};
    
    if (condominioData.nome !== undefined) {
      payload.nome = String(condominioData.nome || '').trim();
    }
    if (condominioData.tipoLeitura !== undefined) {
      payload.tipo_leitura = condominioData.tipoLeitura || 'Água e Gás';
    }
    if (condominioData.diaLeitura !== undefined) {
      payload.dia_leitura = String(condominioData.diaLeitura || '').trim();
    }
    if (condominioData.apartamentos !== undefined && condominioData.apartamentos !== null) {
      const apt = Number(condominioData.apartamentos);
      payload.apartamentos = Number.isFinite(apt) ? apt : 0;
    }
    if (condominioData.valor !== undefined && condominioData.valor !== null) {
      const val = Number(condominioData.valor);
      payload.valor = Number.isFinite(val) ? val : 0;
    }
    if (condominioData.endereco !== undefined) {
      payload.endereco = condominioData.endereco?.trim() || null;
    }
    if (condominioData.instrucoesAcesso !== undefined) {
      payload.instrucoes_acesso = condominioData.instrucoesAcesso?.trim() || null;
    }
    if (condominioData.contatoSindico !== undefined) {
      payload.telefone_sindico = condominioData.contatoSindico?.trim() || null;
    }
    if (condominioData.latitude !== undefined) {
      payload.latitude = condominioData.latitude === null ? null : Number(condominioData.latitude);
    }
    if (condominioData.longitude !== undefined) {
      payload.longitude = condominioData.longitude === null ? null : Number(condominioData.longitude);
    }
    // Regra de lançamento no uCondo: só o dono do condomínio altera.
    if (!compartilhado && condominioData.lancaAdiantadoUcondo !== undefined) {
      payload.ucondo_meses_adiante = mesesAdianteDoCampo(condominioData.lancaAdiantadoUcondo === true);
    }
    
    if (compartilhado) {
      const { error } = await client.rpc('equipe_editar_dados_de_campo', {
        p_condominio_id: id,
        p_dados: payload,
      });
      if (error) throwDatabaseError('Não foi possível atualizar o condomínio da equipe', error);
      return condominioData;
    }

    const userId = await getAuthenticatedUserId();
    const { data, error } = await client
      .from('condominios')
      .update(payload)
      .eq('id', id)
      .eq('user_id', userId)
      .select('*, leituras(*)')
      .single();

    if (error) {
      console.error('Erro detalhado Supabase:', error);
      throwDatabaseError('Não foi possível atualizar o condomínio', error);
    }

    return toApplicationCondominio(data);
  } catch (error) {
    throw error instanceof Error ? error : new Error('Não foi possível atualizar o condomínio.');
  }
};

export const deletarCondominio = async (id, { compartilhado = false } = {}) => {
  try {
    const client = requireSupabase();
    if (compartilhado) {
      const { error } = await client.rpc('equipe_ocultar_condominio', { p_condominio_id: id });
      if (error) throwDatabaseError('Não foi possível remover o condomínio da sua lista', error);
      return { id };
    }
    const userId = await getAuthenticatedUserId();
    const { error } = await client.from('condominios').delete().eq('id', id).eq('user_id', userId);

    if (error) {
      throwDatabaseError('Não foi possível excluir o condomínio', error);
    }

    return { id };
  } catch (error) {
    throw error instanceof Error ? error : new Error('Não foi possível excluir o condomínio.');
  }
};

export const alternarStatusLeitura = async (condominioId, mesReferencia = getCurrentMonthKey(), statusAtual = false, contexto = null) => {
  contexto?.assertActive();
  const client = contexto?.client || requireSupabase();
  const { data, error } = await client.rpc('equipe_definir_conclusao_ucondo', {
    p_condominio_id: condominioId,
    p_mes: mesReferencia,
    p_solicitada: !statusAtual,
  });
  contexto?.assertActive();
  if (error?.code === 'PGRST202') throw new Error('O servidor ainda não disponibiliza a confirmação de conclusão.');
  if (error) throwDatabaseError('Não foi possível atualizar a marcação', error);
  return data;
};
