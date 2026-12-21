// Aba "Agora": envios em andamento ou pausados + atalhos para o histórico.
import { AlertCircle, CheckCircle2, Inbox } from 'lucide-react';
import CardEnvioAgora from './CardEnvioAgora';

function Atalho({ Icone, tipo, titulo, valor, onClick }) {
  return (
    <button type="button" className={`envios-atalho envios-atalho--${tipo}`} onClick={onClick}>
      <Icone size={20} aria-hidden="true" />
      <span>
        <span className="envios-atalho-titulo">{titulo}</span>
        <span className="envios-atalho-valor">{valor}</span>
      </span>
    </button>
  );
}

export default function PainelAgora({
  itens, agora, contagemHistorico, retomandoId, onRetomar, onConferir, renderSugestao, onVerHistorico,
  substituicaoEmResposta, onResponderSubstituicao,
}) {
  const { concluidos, falhas } = contagemHistorico;
  return (
    <div className="envios-painel">
      {itens.length === 0 ? (
        <div className="envios-vazio">
          <Inbox size={34} aria-hidden="true" />
          <p className="envios-vazio-titulo">Nenhum envio rodando agora</p>
          <p className="envios-vazio-texto">Quando você mandar um condomínio para o uCondo, o andamento aparece aqui.</p>
        </div>
      ) : itens.map(card => (
        <CardEnvioAgora
          key={card.id}
          card={card}
          agora={agora}
          ocupado={retomandoId !== null}
          retomando={retomandoId === card.id}
          onRetomar={onRetomar}
          onConferir={onConferir}
          substituicaoEmResposta={substituicaoEmResposta}
          onResponderSubstituicao={onResponderSubstituicao}
          sugestao={card.sugestaoMes ? renderSugestao(card) : null}
        />
      ))}

      {(concluidos > 0 || falhas > 0) && (
        <div className="envios-atalhos">
          <Atalho Icone={CheckCircle2} tipo="ok" titulo="Concluídos" valor={`${concluidos} no histórico`}
            onClick={() => onVerHistorico('concluidos')} />
          <Atalho Icone={AlertCircle} tipo="falha" titulo="Com falha"
            valor={falhas ? `${falhas} para ver` : 'Nenhuma'} onClick={() => onVerHistorico('falhas')} />
        </div>
      )}
    </div>
  );
}
