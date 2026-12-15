export const getCurrentMonthKey = (data = new Date()) =>
  `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}`;

// O status pertence ao mês; os demais dados do condomínio são preservados.
export const leiturasParaMes = (leituras, mesReferencia, pendencias = []) => {
  const statusPendentes = new Map();
  for (const item of pendencias) {
    if (item.mes_referencia === mesReferencia && typeof item.completo === 'boolean') {
      statusPendentes.set(String(item.id), item);
    }
  }
  return leituras.map(item => {
    const pendencia = statusPendentes.get(String(item.id));
    const mesmoMes = item.mesReferencia === mesReferencia;
    const estado = { ...item, mesReferencia, completo: pendencia
      ? !pendencia.intencao_ucondo && pendencia.completo
      : mesmoMes && Boolean(item.completo) };
    if ('conclusaoPendente' in item || pendencia?.intencao_ucondo) {
      estado.conclusaoPendente = pendencia
        ? Boolean(pendencia.intencao_ucondo && pendencia.completo)
        : mesmoMes && Boolean(item.conclusaoPendente);
    }
    return estado;
  });
};
