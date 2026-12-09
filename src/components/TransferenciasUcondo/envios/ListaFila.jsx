// Aba "Na fila": envios esperando a vez do robô e os que ainda sobem do celular.
import { ListOrdered, WifiOff } from 'lucide-react';
import { nomeMes, rotuloServicos } from '../../../utils/enviosUcondoApresentacao';

function ItemFila({ card, posicao, proximo }) {
  const local = !card.remoto;
  const resumo = [rotuloServicos(card.servicos), nomeMes(card.periodo), card.total ? `${card.total} unidades` : '']
    .filter(Boolean).join(' · ');
  return (
    <li className={`envios-fila-item ${local ? 'local' : proximo ? 'proximo' : ''}`}>
      <span className="envios-fila-posicao" aria-hidden="true">
        {local ? <WifiOff size={16} /> : posicao}
      </span>
      <span className="envios-fila-info">
        <strong>{card.nome}</strong>
        <span className={local ? 'envios-fila-alerta' : ''}>
          {local
            ? (card.falhou ? card.detalhe : `Ainda no celular · ${card.sincronizadas} de ${card.total} subiram`)
            : resumo}
        </span>
      </span>
      {!local && <span className={`envios-fila-estado ${proximo ? 'proximo' : ''}`}>{proximo ? 'Próximo' : 'Aguardando'}</span>}
    </li>
  );
}

export default function ListaFila({ itens }) {
  if (!itens.length) {
    return (
      <div className="envios-vazio">
        <ListOrdered size={34} aria-hidden="true" />
        <p className="envios-vazio-titulo">Fila vazia</p>
        <p className="envios-vazio-texto">Quando você mandar mais de um condomínio, eles esperam a vez aqui.</p>
      </div>
    );
  }
  const remotos = itens.filter(c => c.remoto);
  const temLocal = itens.some(c => !c.remoto);
  return (
    <div className="envios-painel">
      <p className="envios-ajuda">O robô envia um por vez, nesta ordem. Você pode continuar fotografando enquanto isso.</p>
      <ol className="envios-fila">
        {remotos.map((card, i) => <ItemFila key={card.id} card={card} posicao={i + 1} proximo={i === 0} />)}
        {itens.filter(c => !c.remoto).map(card => <ItemFila key={card.id} card={card} />)}
      </ol>
      {temLocal && (
        <p className="envios-ajuda envios-ajuda--centro">
          Os amarelos ainda estão subindo do celular. Deixe o app com internet.
        </p>
      )}
    </div>
  );
}
