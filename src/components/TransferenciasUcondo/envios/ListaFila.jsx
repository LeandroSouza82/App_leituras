import { Clock3, ListOrdered, WifiOff } from 'lucide-react';
import {
  envioAwsEmExecucao, fotosEsperadas, leiturasEsperadas, motivoEsperaUcondo, rotuloMes, rotuloServicos, tempoRelativo,
} from '../../../utils/enviosUcondoApresentacao';

export default function ListaFila({ itens, agora, servidor }) {
  if (!itens.length) {
    return (
      <div className="envios-vazio">
        <ListOrdered size={34} aria-hidden="true" />
        <p className="envios-vazio-titulo">Fila vazia</p>
      </div>
    );
  }

  const ativoAws = itens.some(card => card.remoto && card.destinoExecucao === 'aws')
    ? envioAwsEmExecucao(agora, servidor)
    : null;

  return (
    <div className="envios-painel">
      {ativoAws && (
        <section className="envios-card" aria-label="Envio em execução no servidor">
          <header className="envios-card-topo">
            <strong className="envios-card-nome">{ativoAws.nome}</strong>
            <span className="envios-chip">Em execução na AWS</span>
          </header>
          {ativoAws.enviadoPor && <p className="envios-card-autor">Enviado por {ativoAws.enviadoPor}</p>}
          <p className="envios-nota">
            {ativoAws.leituras} de {leiturasEsperadas(ativoAws)} leituras confirmadas
            {' · '}
            {ativoAws.fotos} de {fotosEsperadas(ativoAws)} fotos confirmadas
          </p>
        </section>
      )}
      <ul className="envios-fila">
        {itens.map(card => {
          const local = !card.remoto;
          const Icone = local ? WifiOff : Clock3;
          const resumo = [rotuloServicos(card.servicos), rotuloMes(card.periodo),
            card.total ? `${card.total} unidades` : '', tempoRelativo(card.criadoEm)].filter(Boolean).join(' · ');
          return (
            <li key={card.id} className={`envios-fila-item ${local ? 'local' : ''}`}>
              <span className="envios-fila-posicao"><Icone size={16} aria-hidden="true" /></span>
              <span className="envios-fila-info">
                <strong>{card.nome}</strong>
                <span>{resumo}</span>
                {card.enviadoPor && <span>Enviado por {card.enviadoPor}</span>}
                <span className={local ? 'envios-fila-alerta' : ''}>
                  {local ? `Ainda no celular · ${card.sincronizadas} de ${card.total} sincronizadas`
                    : motivoEsperaUcondo(ativoAws, servidor, card.destinoExecucao)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
