import { Filesystem, Directory } from './arquivosOffline.js';
import { supabase } from './supabase';
import { criarReenvioNuvem } from './reenvioNuvemCore.js';
import { bytesDeBase64 } from './limpezaFotosCore.js';

export const statusFotosRemovidas = async (caminhos) => {
  if (!caminhos?.length) return new Set();
  const removidas = new Set();
  for (let i = 0; i < caminhos.length; i += 200) {
    const { data, error } = await supabase.rpc('fotos_removidas_nuvem_status', { p_caminhos: caminhos.slice(i, i + 200) });
    if (error) throw error;
    for (const r of data || []) removidas.add(r.caminho);
  }
  return removidas;
};

// Condomínio/serviço/mês com envio confirmado no uCondo (robô ou conferência manual).
export const enviosUcondoConfirmados = async () => {
  const { data, error } = await supabase.rpc('envios_ucondo_confirmados');
  if (error) throw error;
  return data || [];
};

export const reenvioNuvemService = criarReenvioNuvem({
  // A API devolve no máximo 1000 linhas por consulta: pagina até acabar.
  buscarLeituras: async ({ inicio, fim, condominioNome }) => {
    const linhas = [];
    for (let de = 0; ; de += 1000) {
      let q = supabase
        .from('leituras_detalhes')
        .select('id, condominio_nome, data_leitura, foto_url')
        .gte('data_leitura', inicio)
        .lt('data_leitura', fim)
        .neq('foto_url', '')
        .order('id', { ascending: true })
        .range(de, de + 999);
      if (condominioNome) q = q.ilike('condominio_nome', condominioNome.replace(/[%_\\]/g, (c) => `\\${c}`));
      const { data, error } = await q;
      if (error) throw error;
      linhas.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return linhas;
  },
  statusRemovidas: statusFotosRemovidas,
  lerArquivo: async (path) => (await Filesystem.readFile({ path, directory: Directory.Data })).data,
  enviarArquivo: async (caminho, base64) => {
    const blob = new Blob([bytesDeBase64(base64)], { type: 'image/jpeg' });
    const { error } = await supabase.storage.from('fotos_leituras').upload(caminho, blob, { contentType: 'image/jpeg', upsert: true });
    if (error) throw error;
  },
  marcarRestauradas: async (caminhos) => {
    const { data, error } = await supabase.rpc('marcar_fotos_restauradas', { p_caminhos: caminhos });
    if (error) throw error;
    return data || 0;
  },
});
