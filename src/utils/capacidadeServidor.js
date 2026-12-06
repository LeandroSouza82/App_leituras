// Regras do painel "Capacidade do servidor" (puras, testáveis).

export const NIVEL_ATENCAO = 70;
export const NIVEL_CRITICO = 90;

export const nivelDoUso = (pct) => (pct >= NIVEL_CRITICO ? 'critico' : pct >= NIVEL_ATENCAO ? 'atencao' : 'ok');

const pct = (usado, limite) => (limite > 0 ? Math.min(100, Math.round((Number(usado) / Number(limite)) * 1000) / 10) : 0);

/** Resume o retorno de capacidade_servidor() para a tela. */
export const avaliarCapacidade = (d) => {
  const fotos = { usado: Number(d?.storage_bytes || 0), limite: Number(d?.storage_limite || 0) };
  fotos.pct = pct(fotos.usado, fotos.limite);
  fotos.nivel = nivelDoUso(fotos.pct);
  const banco = { usado: Number(d?.banco_bytes || 0), limite: Number(d?.banco_limite || 0) };
  banco.pct = pct(banco.usado, banco.limite);
  banco.nivel = nivelDoUso(banco.pct);
  const semEnvio = Array.isArray(d?.sem_envio_15_dias) ? d.sem_envio_15_dias : [];
  const piorNivel = [fotos.nivel, banco.nivel].includes('critico') ? 'critico'
    : [fotos.nivel, banco.nivel].includes('atencao') ? 'atencao' : 'ok';
  return {
    fotos, banco, semEnvio, piorNivel,
    precisaAtencao: piorNivel !== 'ok' || semEnvio.length > 0,
    entrada30Dias: Number(d?.entrada_30_dias_bytes || 0),
    fotosNaNuvem: Number(d?.fotos_na_nuvem || 0),
    aguardandoEnvio: Number(d?.fotos_aguardando_envio || 0),
    limpeza: { ultima: d?.limpeza_ultima || null, fotos: Number(d?.limpeza_total_fotos || 0), bytes: Number(d?.limpeza_total_bytes || 0) },
  };
};

export const mensagemNivel = {
  ok: 'Tudo certo. Há bastante espaço livre.',
  atencao: 'Atenção: passou de 70%. Vale acompanhar e verificar se o robô está enviando ao uCondo.',
  critico: 'Quase cheio: acima de 90%. Se encher, novas fotos deixam de subir para a nuvem.',
};
