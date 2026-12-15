// Card de um envio em andamento (ou pausado) na aba "Agora".
import { AlertTriangle, Camera, CheckCircle2, CircleSlash, ClipboardList, Droplet, Flame, Play, Smartphone, Zap } from 'lucide-react';
import AtividadeRobo from './AtividadeRobo';
import LinhaEtapa from './LinhaEtapa';
import DiagnosticoEnvio from './DiagnosticoEnvio';
import {
  explicacaoFalha, fotosEsperadas, leiturasEsperadas, rotuloMes, rotuloServicos, tituloEtapa,
} from '../../../utils/enviosUcondoApresentacao';

const VISUAL_SERVICOS = new Map([
  ['AGUA', { classe: 'agua', Icone: Droplet }],
  ['GAS', { classe: 'gas', Icone: Flame }],
  ['ENERGIA', { classe: 'energia', Icone: Zap }],
]);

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

function ProgressoPorServico({ servicos, aguardar }) {
  const ativo = servicos.find(s => s.tom === 'ativo');
  return (
    <ul className="envios-servicos" aria-label="Progresso por serviço">
      {servicos.map(s => {
        const visual = VISUAL_SERVICOS.get(s.servico);
        const classe = visual ? ` envios-servico--${visual.classe}` : '';
        const Icone = visual?.Icone;
        return (
          <li key={s.servico} className={`envios-servico envios-servico--${s.tom}${classe}`}>
            <div className="envios-servico-linha">
              <strong className="envios-servico-nome">
                {Icone && <Icone className="envios-servico-icone" size={18} aria-hidden="true" />}
                {rotuloServicos([s.servico])}
              </strong>
              <span className="envios-servico-estado">{s.estado}</span>
            </div>
            {s.fotos !== null && s.totalFotos !== null && (
              <div className="envios-servico-linha">
                <span>Fotos confirmadas</span>
                <strong>{contagem(s.fotos, s.totalFotos)}</strong>
              </div>
            )}
            {aguardar && s.tom === 'pausado' && (
              <p>{ativo
                ? `Aguarde o envio de ${rotuloServicos([ativo.servico])} terminar para retomar ${rotuloServicos([s.servico])}.`
                : 'Aguarde o envio em andamento terminar para retomar.'}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function CardEnvioAgora({
  card, ocupado, retomando, onRetomar, onConferir, sugestao,
}) {
  const porServico = card.remoto && card.progressoPorServico?.length > 1;
  const falhou = card.falhou && !card.completo;
  const pausado = falhou && !(porServico && card.loteEmAndamento);
  const titulo = porServico ? 'Progresso geral' : tituloEtapa(card);
  const podeAgir = (card.falhou || card.podeContinuar) && !card.completo
    && !card.bloqueiaRetomada && !card.sugestaoMes && !card.loteEmAndamento;

  return (
    <article className={`envios-card ${pausado ? 'pausado' : ''}`}>
      <header className="envios-card-topo">
        <strong className="envios-card-nome">{card.nome}</strong>
        <span className="envios-chip">{rotuloMes(card.periodoLancamento || card.periodo)}</span>
      </header>
      <p className="envios-card-autor">{[rotuloServicos(!porServico && card.servicoAtual ? [card.servicoAtual] : card.servicos),
        card.iniciadoEm && 'Início ' + new Date(card.iniciadoEm).toLocaleTimeString('pt-BR')].filter(Boolean).join(' · ')}</p>
      {card.enviadoPor && <p className="envios-card-autor">Enviado por {card.enviadoPor}</p>}

      <div className="envios-card-status">
        <span className="envios-card-titulo">
          {pausado && <AlertTriangle size={18} aria-hidden="true" />}
          {titulo}
        </span>
        <span className="envios-card-percentual">{card.percentual}%</span>
      </div>
      <div className="envios-barra" role="progressbar" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={card.percentual} aria-label={`${card.nome}: ${titulo}`}>
        <div className="envios-barra-preenchida" style={{ width: `${card.percentual}%` }} />
      </div>

      {card.remoto ? <EtapasRemotas card={card} /> : (
        <div className="envios-etapas">
          <LinhaEtapa Icone={Smartphone} estado="andando" rotulo="Subindo do celular"
            valor={contagem(card.sincronizadas, card.total)} />
        </div>
      )}

      {porServico && <ProgressoPorServico servicos={card.progressoPorServico} aguardar={card.loteEmAndamento} />}

      <AtividadeRobo card={card} />

      {sugestao}

      {falhou && !card.sugestaoMes && (
        card.diagnostico ? <DiagnosticoEnvio diagnostico={card.diagnostico} /> :
          <div className="envios-pausa"><p>{explicacaoFalha(card)}</p></div>
      )}

      {card.exigeConferencia && (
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

    </article>
  );
}
