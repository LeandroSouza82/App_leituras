// Card de um envio em andamento (ou pausado) na aba "Agora".
import { AlertTriangle, Camera, CheckCircle2, CircleSlash, ClipboardList, Play, Smartphone } from 'lucide-react';
import LinhaEtapa from './LinhaEtapa';
import DiagnosticoEnvio from './DiagnosticoEnvio';
import PendenciasUnidade from './PendenciasUnidade';
import {
  explicacaoFalha, fotosEsperadas, leiturasEsperadas, rotuloMes, rotuloServicos, tempoRelativo, tituloEtapa,
} from '../../../utils/enviosUcondoApresentacao';

const contagem = (feito, total) => `${feito} de ${total}`;

function EtapasRemotas({ card }) {
  const leiturasTotal = leiturasEsperadas(card);
  const fotosTotal = fotosEsperadas(card);
  const leiturasOk = card.leituras >= leiturasTotal && leiturasTotal > 0;
  return (
    <div className="envios-etapas">
      <LinhaEtapa Icone={leiturasOk ? CheckCircle2 : ClipboardList} estado={leiturasOk ? 'ok' : 'andando'}
        rotulo="Leituras confirmadas" valor={contagem(card.leituras, leiturasTotal)} />
      <LinhaEtapa Icone={card.fotos >= fotosTotal && fotosTotal > 0 ? CheckCircle2 : Camera}
        estado={card.fotos >= fotosTotal && fotosTotal > 0 ? 'ok' : leiturasOk ? 'andando' : 'normal'}
        rotulo="Fotos confirmadas" valor={contagem(card.fotos, fotosTotal)} />
      {fotosTotal > card.fotos && <p className="envios-nota">{fotosTotal - card.fotos} fotos restantes</p>}
      {card.semFoto > 0 && (
        <LinhaEtapa Icone={CircleSlash} estado="neutro" rotulo="Sem medidor (sem foto)" valor={card.semFoto} />
      )}
    </div>
  );
}

function SinalRobo({ card, agora }) {
  if (!card.remoto || !card.atualizadoEm || card.completo || card.falhou) return null;
  const quando = tempoRelativo(card.atualizadoEm, agora);
  const semSinal = card.etapa === 'Sem atualização do robô';
  return (
    <p className={`envios-sinal ${semSinal ? 'sem-sinal' : ''}`}>
      <span className="envios-sinal-ponto" aria-hidden="true" />
      {semSinal ? `Sem sinal do robô · última atualização: ${quando}` : `Robô ativo · atualizado ${quando}`}
    </p>
  );
}

export default function CardEnvioAgora({
  card, agora, ocupado, retomando, onRetomar, onConferir, sugestao,
  substituicaoEmResposta, onResponderSubstituicao,
}) {
  const pausado = card.falhou && !card.completo;
  const pedido = card.substituicao;
  const aguardandoResposta = Boolean(substituicaoEmResposta);
  const podeAgir = !pedido && (card.falhou || card.podeContinuar) && !card.completo && !card.bloqueiaRetomada && !card.sugestaoMes;

  return (
    <article className={`envios-card ${pausado ? 'pausado' : ''}`}>
      <header className="envios-card-topo">
        <strong className="envios-card-nome">{card.nome}</strong>
        <span className="envios-chip">{rotuloMes(card.periodoLancamento || card.periodo)}</span>
      </header>
      <p className="envios-card-autor">{[rotuloServicos(card.servicoAtual ? [card.servicoAtual] : card.servicos),
        card.iniciadoEm && 'Início ' + new Date(card.iniciadoEm).toLocaleTimeString('pt-BR')].filter(Boolean).join(' · ')}</p>
      {card.enviadoPor && <p className="envios-card-autor">Enviado por {card.enviadoPor}</p>}

      <div className="envios-card-status">
        <span className="envios-card-titulo">
          {pausado && <AlertTriangle size={18} aria-hidden="true" />}
          {pedido ? 'Aguardando sua autorização' : tituloEtapa(card)}
        </span>
        <span className="envios-card-percentual">{card.percentual}%</span>
      </div>
      <div className="envios-barra" role="progressbar" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={card.percentual} aria-label={`${card.nome}: ${tituloEtapa(card)}`}>
        <div className="envios-barra-preenchida" style={{ width: `${card.percentual}%` }} />
      </div>

      {card.remoto ? <EtapasRemotas card={card} /> : (
        <div className="envios-etapas">
          <LinhaEtapa Icone={Smartphone} estado="andando" rotulo="Subindo do celular"
            valor={contagem(card.sincronizadas, card.total)} />
        </div>
      )}

      {card.unidadeAtual && <p className="envios-nota">Unidade {card.unidadeAtual}</p>}

      {pedido && (
        <section className="envios-pausa" aria-label="Autorização de substituição">
          <p>O uCondo já tem leituras de {rotuloServicos([pedido.servico]).toLowerCase()} para
            {' '}{rotuloMes(pedido.periodo)}. A planilha vai substituir os lançamentos de
            {' '}{pedido.quantidade_leituras} unidades deste condomínio.</p>
          <p>Responda até {new Date(pedido.expira_em).toLocaleTimeString('pt-BR', {
            hour: '2-digit', minute: '2-digit', second: '2-digit',
          })}.</p>
          <button type="button" className="envios-btn envios-btn--principal" disabled={aguardandoResposta}
            onClick={() => onResponderSubstituicao(pedido, true)}>Aceitar e enviar planilha</button>
          <button type="button" className="envios-btn envios-btn--secundario" disabled={aguardandoResposta}
            onClick={() => onResponderSubstituicao(pedido, false)}>Manter lançamentos atuais</button>
        </section>
      )}

      {sugestao}

      {pausado && !pedido && !card.sugestaoMes && (
        card.diagnostico ? <DiagnosticoEnvio diagnostico={card.diagnostico} /> :
          <div className="envios-pausa"><p>{explicacaoFalha(card)}</p></div>
      )}

      {pausado && card.remoto && (
        <PendenciasUnidade trabalhosIds={card.trabalhosIds}
          onTodasDecididas={podeAgir && !ocupado ? () => onRetomar(card) : undefined} />
      )}

      {card.exigeConferencia && !pedido && (
        <button type="button" className="envios-btn envios-btn--secundario" onClick={onConferir}>
          Conferir no AutoFast
        </button>
      )}

      {podeAgir && (
        <button type="button" className="envios-btn envios-btn--principal" disabled={ocupado}
          onClick={() => onRetomar(card)}>
          <Play size={18} aria-hidden="true" />
          {retomando ? 'Continuando…' : 'Continuar envio'}
        </button>
      )}

      {card.tentativaResolvida && (
        <p className="envios-nota">As unidades deste envio foram confirmadas em outra tentativa.</p>
      )}

      <SinalRobo card={card} agora={agora} />
    </article>
  );
}
