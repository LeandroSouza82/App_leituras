// Mês da coleta x mês de lançamento no uCondo.
// Alguns condomínios lançam adiantado: a coleta de dezembro entra como janeiro.

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const REGEX_MES = /^(\d{4})-(0[1-9]|1[0-2])$/;

const partes = (mes) => {
  const m = REGEX_MES.exec(String(mes ?? ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
};

export const mesSeguinte = (mes) => {
  const p = partes(mes);
  if (!p) return null;
  const [ano, m] = p;
  return m === 12 ? `${ano + 1}-01` : `${ano}-${String(m + 1).padStart(2, '0')}`;
};

/** Mês em que o robô lança no uCondo a coleta informada. */
export const mesLancamentoUcondo = (mesColeta, lancaAdiantado) =>
  (lancaAdiantado ? mesSeguinte(mesColeta) : (partes(mesColeta) ? mesColeta : null));

/** '2027-01' -> 'Janeiro/2027'. */
export const rotuloMes = (mes) => {
  const p = partes(mes);
  return p ? `${MESES[p[1] - 1]}/${p[0]}` : '';
};

/** Valor salvo no banco (0 ou 1) a partir da opção do formulário. */
export const mesesAdianteDoCampo = (lancaAdiantado) => (lancaAdiantado ? 1 : 0);
