import { Capacitor } from '@capacitor/core';
import { AppLauncher } from '@capacitor/app-launcher';
import { Share } from '@capacitor/share';
import { supabase } from './supabase.js';
import { mensagemConviteWhatsApp, urlApkConvite } from './conviteEquipe.js';

export async function chamarEquipe(operacao, argumentos, client = supabase) {
  const { data, error } = await client.rpc(operacao, argumentos);
  if (error?.code === 'PGRST202') {
    throw new Error('Convites indisponíveis nesta versão do servidor.');
  }
  if (error) throw error;
  return data;
}

export async function abrirWhatsAppComConvite(link) {
  const texto = mensagemConviteWhatsApp(link, Boolean(urlApkConvite(import.meta.env)));
  const mensagem = encodeURIComponent(texto);

  if (!Capacitor.isNativePlatform()) {
    window.location.assign('https://wa.me/?text=' + mensagem);
    return;
  }

  try {
    const resultado = await AppLauncher.openUrl({ url: 'whatsapp://send?text=' + mensagem });
    if (resultado.completed) return;
  } catch (error) {
    // Em aparelhos com outro aplicativo de mensagens, o seletor permite compartilhar o mesmo convite.
  }

  await Share.share({ text: texto, dialogTitle: 'Compartilhar convite' });
}
