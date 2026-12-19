// Pendências abertas de um envio, com as decisões de 1 clique.
// Só aparece quando o robô deixou alguma unidade (ou o envio inteiro) esperando decisão.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { decidirPendencia, listarPendencias, recursoPendenciasAtivo } from '../../../services/pendenciasUnidadeService';
import {
  acoesDaPendencia, chaveDecisao, estadoDaPendencia, motivoDaPendencia, pendenciasVisiveis, tituloDaPendencia,
} from '../../../utils/pendenciasUnidade';
import './PendenciasUnidade.css';

export default function PendenciasUnidade({ trabalhosIds, onTodasDecididas }) {
  const [lista, setLista] = useState([]);
  const [enviando, setEnviando] = useState(null);
  const [aviso, setAviso] = useState('');
  const emVoo = useRef(new Set());
  const chave = (trabalhosIds || []).join(',');

  const carregar = useCallback(async () => {
    try { setLista(pendenciasVisiveis(await listarPendencias(chave ? chave.split(',') : []))); }
    catch (e) { setAviso(e.message); }
  }, [chave]);

  useEffect(() => { if (recursoPendenciasAtivo()) carregar(); }, [carregar]);

  const decidir = async (pendencia, acao) => {
    const id = chaveDecisao(pendencia.id, acao);
    if (emVoo.current.has(pendencia.id)) return; // duplo toque não dispara dois pedidos
    emVoo.current.add(pendencia.id);
    setEnviando(id);
    setAviso('');
    try {
      const resposta = await decidirPendencia(pendencia.id, acao, id);
      const nova = lista.map(p => (p.id === pendencia.id
        ? { ...p, status: resposta?.status || 'decidida', decisao: resposta?.decisao || acao } : p));
      setLista(nova);
      // Decidiu a última: o robô já pode continuar (mesma ação do botão "Continuar envio").
      if (onTodasDecididas && !nova.some(p => p.status === 'aberta')) onTodasDecididas();
    } catch (e) {
      setAviso(e.message);
      carregar();
    } finally {
      emVoo.current.delete(pendencia.id);
      setEnviando(null);
    }
  };

  if (!lista.length && !aviso) return null;

  return (
    <section className="pendencias-unidade" aria-label="Pendências do envio">
      {aviso && <p className="pendencias-unidade-aviso" role="alert">{aviso}</p>}
      {lista.map(p => {
        const estado = estadoDaPendencia(p);
        return (
          <div key={p.id} className="pendencias-unidade-item">
            <p className="pendencias-unidade-titulo">
              <AlertCircle size={16} aria-hidden="true" />
              <strong>{tituloDaPendencia(p)}</strong>
              <span className="pendencias-unidade-estado">{estado.rotulo}</span>
            </p>
            <p className="pendencias-unidade-motivo">{motivoDaPendencia(p)}</p>
            {estado.botoes && (
              <div className="pendencias-unidade-acoes">
                {acoesDaPendencia(p.codigo).map(acao => (
                  <button key={acao.id} type="button" disabled={enviando !== null}
                    className={`envios-btn envios-btn--${acao.tipo}`} onClick={() => decidir(p, acao.id)}>
                    {enviando === chaveDecisao(p.id, acao.id) ? 'Enviando…' : acao.rotulo}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
