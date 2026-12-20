// Aba "Histórico": tudo que já foi lançado e as falhas, por mês, com filtro.
import { useState } from 'react';
import DiagnosticoEnvio from './DiagnosticoEnvio';
import PendenciasUnidade from './PendenciasUnidade';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, History, Play } from 'lucide-react';
import {
  agruparPorMes, contarHistorico, explicacaoFalha, fotosEsperadas, leiturasEsperadas,
  resumoHistorico, rotuloServicos, tempoRelativo,
} from '../../../utils/enviosUcondoApresentacao';

const FILTROS = [
  { id: 'todos', rotulo: () => 'Todos', aceita: () => true },
  { id: 'concluidos', rotulo: n => `Concluídos · ${n.concluidos}`, aceita: c => c.completo },
  { id: 'falhas', rotulo: n => `Com falha · ${n.falhas}`, aceita: c => !c.completo && c.falhou && !c.resolvidaPor },
];

function DetalheEnvio({ card, agora, ocupado, retomando, onRetomar, onConferir }) {
  const falha = !card.completo && card.falhou;
  const podeContinuar = falha && !card.bloqueiaRetomada && !card.sugestaoMes;
  return (
    <div className="envios-hist-detalhe">
      <p>{rotuloServicos(card.servicos)}</p>
      <p>Leituras lançadas: <strong>{card.leituras} de {leiturasEsperadas(card)}</strong></p>
      <p>Fotos enviadas: <strong>{card.fotos} de {fotosEsperadas(card)}</strong></p>
      {card.semFoto > 0 && <p>Sem medidor (sem foto): <strong>{card.semFoto}</strong></p>}
      {card.enviadoPor && <p>Enviado por {card.enviadoPor}</p>}
      {card.autoresColeta?.length > 0 && <p>Coleta registrada por {card.autoresColeta.join(', ')}</p>}
      {card.responsavelConclusao && <p>Conclusão marcada por {card.responsavelConclusao}</p>}
      {card.atualizadoEm && <p>Última atividade: {tempoRelativo(card.atualizadoEm, agora)}</p>}
      {card.iniciadoEm && <p>Início {new Date(card.iniciadoEm).toLocaleString('pt-BR')}</p>}
      {card.finalizadoEm && <p>Término {new Date(card.finalizadoEm).toLocaleString('pt-BR')}</p>}
      {card.resolvidaPor && <p>Uma transferência posterior confirmou as unidades deste envio com seu próprio manifesto.</p>}
      {card.unidadeCorrigida && <p>Unidade corrigida no envio posterior {card.unidadeCorrigida}</p>}
      {card.diagnostico ? <DiagnosticoEnvio diagnostico={card.diagnostico} resolvidaPor={card.resolvidaPor} />
        : falha && !card.resolvidaPor && <p className="envios-hist-explicacao">{explicacaoFalha(card)}</p>}
      {falha && !card.resolvidaPor && card.remoto && (
        <PendenciasUnidade trabalhosIds={card.trabalhosIds}
          onTodasDecididas={podeContinuar && !ocupado ? () => onRetomar(card) : undefined} />
      )}
      {card.exigeConferencia && (
        <button type="button" className="envios-btn envios-btn--secundario" onClick={onConferir}>
          Conferir no AutoFast
        </button>
      )}
      {podeContinuar && (
        <button type="button" className="envios-btn envios-btn--principal" disabled={ocupado}
          onClick={() => onRetomar(card)}>
          <Play size={18} aria-hidden="true" />
          {retomando ? 'Continuando…' : 'Continuar envio'}
        </button>
      )}
    </div>
  );
}

export default function ListaHistorico({ itens, filtroInicial = 'todos', agora, retomandoId, onRetomar, onConferir, temMais, carregandoMais, onMais }) {
  const [filtro, setFiltro] = useState(filtroInicial);
  const [abertoId, setAbertoId] = useState(null);
  const contagem = contarHistorico(itens);
  const ativo = FILTROS.find(f => f.id === filtro) || FILTROS[0];
  const grupos = agruparPorMes(itens.filter(ativo.aceita));

  if (!itens.length && !temMais) {
    return (
      <div className="envios-vazio">
        <History size={34} aria-hidden="true" />
        <p className="envios-vazio-titulo">Nada no histórico ainda</p>
        <p className="envios-vazio-texto">Os envios concluídos aparecem aqui, separados por mês.</p>
      </div>
    );
  }

  return (
    <div className="envios-painel">
      <div className="envios-filtros" role="group" aria-label="Filtrar histórico">
        {FILTROS.map(f => (
          <button key={f.id} type="button" aria-pressed={filtro === f.id}
            className={`envios-filtro ${filtro === f.id ? 'ativo' : ''}`} onClick={() => setFiltro(f.id)}>
            {f.rotulo(contagem)}
          </button>
        ))}
      </div>

      {grupos.length === 0 && <p className="envios-ajuda envios-ajuda--centro">Nenhum envio neste filtro.</p>}

      {grupos.map(grupo => (
        <section key={grupo.periodo} className="envios-hist-grupo">
          <h3 className="envios-hist-mes">{grupo.rotulo}</h3>
          <ul className="envios-hist-lista">
            {grupo.itens.map(card => {
              const falha = !card.completo && card.falhou;
              const aberto = abertoId === card.id;
              const Seta = aberto ? ChevronDown : ChevronRight;
              return (
                <li key={card.id} className={`envios-hist-item ${falha ? 'falha' : 'ok'}`}>
                  <button type="button" className="envios-hist-linha" aria-expanded={aberto}
                    onClick={() => setAbertoId(aberto ? null : card.id)}>
                    {falha
                      ? <AlertCircle size={22} aria-hidden="true" className="envios-hist-icone" />
                      : <CheckCircle2 size={22} aria-hidden="true" className="envios-hist-icone" />}
                    <span className="envios-hist-info">
                      <strong>{card.nome}</strong>
                      <span>{resumoHistorico(card)}</span>
                    </span>
                    <span className="envios-hist-lado">
                      <span>{tempoRelativo(card.atualizadoEm || card.criadoEm, agora)}</span>
                      <Seta size={16} aria-hidden="true" />
                    </span>
                  </button>
                  {aberto && (
                    <DetalheEnvio card={card} agora={agora} ocupado={retomandoId !== null}
                      retomando={retomandoId === card.id} onRetomar={onRetomar} onConferir={onConferir} />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {temMais && <button type="button" className="envios-btn envios-btn--secundario" onClick={onMais} disabled={carregandoMais}>
        {carregandoMais ? 'Carregando…' : 'Carregar mais envios'}
      </button>}
    </div>
  );
}
