import { useEffect, useState } from 'react';
import { sinalRoboRecente } from '../../../services/ucondoTransferModel';
import { rotuloServicos, tempoRelativo } from '../../../utils/enviosUcondoApresentacao';

function IlustracaoRobo({ estado }) {
  return (
    <svg className="envios-robo-ilustracao" viewBox="0 0 150 118" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="53" cy="104" rx="41" ry="6" fill="currentColor" opacity=".12" stroke="none" />
      <g className="envios-robo-cabeca">
        <path d="M53 40V27" /><circle cx="53" cy="22" r="5" fill="white" />
        <path d="M18 61h-7v17h7m70-17h7v17h-7" />
        <rect x="18" y="40" width="70" height="57" rx="17" fill="white" />
        {estado === 'pausado' ? (
          <path d="M35 64l9 4m17 0 9-4M44 85q9-11 18 0" />
        ) : (
          <path d="M33 65q5-9 11 0m18 0q5-9 11 0M44 81q9 6 18 0" />
        )}
      </g>
      {estado === 'trabalhando' && (
        <g className="envios-robo-foto">
          <rect x="106" y="39" width="33" height="28" rx="5" fill="white" />
          <circle cx="130" cy="47" r="2" /><path d="m111 61 8-9 6 7 4-4 5 6" />
        </g>
      )}
      {estado === 'aguardando' && (
        <path className="envios-robo-ampulheta" d="M108 42h27m-27 33h27m-23-33v7l9 9-9 9v8m19-33v7l-10 9 10 9v8" />
      )}
      {estado === 'pausado' && (
        <g><rect x="106" y="43" width="31" height="31" rx="8" fill="white" /><path d="M117 51v15m9-15v15" /></g>
      )}
    </svg>
  );
}

export default function AtividadeRobo({ card }) {
  const atividade = card.atividadeRobo;
  const temAtividade = Boolean(atividade);
  const [agora, setAgora] = useState(Date.now);
  useEffect(() => {
    if (!temAtividade) return;
    const timer = setInterval(() => setAgora(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [temAtividade]);

  const pausado = card.falhou && !card.loteEmAndamento;
  if (!card.remoto || card.completo || (!atividade && !pausado)) return null;
  const semSinal = atividade && !sinalRoboRecente(atividade.sinalEm, agora);
  const aguardando = semSinal || atividade?.aguardaDecisao;
  const estado = pausado ? 'pausado' : aguardando ? 'aguardando' : 'trabalhando';
  const servicosPausados = card.progressoPorServico?.filter(s => s.tom === 'pausado').map(s => s.servico) || [];
  const servico = rotuloServicos(pausado ? servicosPausados : card.servicoAtual ? [card.servicoAtual] : []);
  const titulo = pausado ? 'Envio pausado' : semSinal ? 'Aguardando atualização'
    : aguardando ? 'Aguardando conferência' : 'Robô trabalhando';
  const quando = tempoRelativo(atividade?.sinalEm, agora);
  const unidadePausada = card.diagnostico?.original?.unidade;
  return (
    <div className={`envios-sinal envios-sinal--${estado}`}>
      <IlustracaoRobo estado={estado} />
      <div>
        <strong role="status">{titulo}{servico && ` · ${servico}`}</strong>
        {pausado ? (
          unidadePausada && <p>Unidade {unidadePausada}</p>
        ) : (
          <>
            {semSinal && <p>{card.servidorOnline && 'O servidor está online. '}O envio{servico && ` de ${servico}`} segue aberto.</p>}
            {atividade?.unidade && (
              <p>{semSinal ? 'Última unidade registrada' : atividade.etapa} · Unidade {atividade.unidade}</p>
            )}
            {quando && <p>Último sinal {quando}</p>}
            {semSinal && <p><strong>Por favor, aguarde.</strong></p>}
          </>
        )}
      </div>
    </div>
  );
}

