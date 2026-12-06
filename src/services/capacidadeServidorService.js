import { supabase } from './supabase';

// O servidor recusa quem não é gestor (equipe_interna.administradores).
export const buscarCapacidadeServidor = async () => {
  const { data, error } = await supabase.rpc('capacidade_servidor');
  if (error) throw error;
  return data;
};
