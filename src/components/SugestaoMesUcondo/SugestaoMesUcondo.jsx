import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { rotuloMes } from '../../utils/mesUcondo.js';
import './SugestaoMesUcondo.css';

/**
 * Pergunta do robô quando o mês do uCondo já estava lançado e o seguinte está vazio.
 * onResponder({ aceitar, sempre }) devolve uma Promise; erros voltam para esta caixa.
 */
const SugestaoMesUcondo = ({ nome, sugestao, ocupado, onResponder }) => {
  const [sempre, setSempre] = useState(true);
  const [erro, setErro] = useState(null);
  const lancado = rotuloMes(sugestao.periodo_lancado);
  const sugerido = rotuloMes(sugestao.periodo_sugerido);

  const responder = async (aceitar) => {
    setErro(null);
    try {
      await onResponder({ aceitar, sempre });
    } catch (e) {
      setErro(e?.message || 'Não foi possível registrar a resposta.');
    }
  };

  return (
    <section className="sugestao-mes-ucondo" role="alert">
      <p className="sugestao-mes-titulo">
        <CalendarClock size={16} aria-hidden="true" /> {nome}: {lancado} já está lançado no uCondo.
      </p>
      <p>Lançar estas leituras em <strong>{sugerido}</strong>? Nada foi alterado até agora.</p>
      <label className="sugestao-mes-sempre">
        <input type="checkbox" checked={sempre} onChange={(e) => setSempre(e.target.checked)} disabled={ocupado} />
        Fazer sempre assim para este condomínio
      </label>
      {erro && <p className="sugestao-mes-erro">{erro}</p>}
      <div className="sugestao-mes-acoes">
        <button type="button" className="sugestao-mes-sim" disabled={ocupado} onClick={() => responder(true)}>
          {ocupado ? 'Enviando...' : `Lançar em ${sugerido}`}
        </button>
        <button type="button" className="sugestao-mes-nao" disabled={ocupado} onClick={() => responder(false)}>
          Cancelar
        </button>
      </div>
    </section>
  );
};

export default SugestaoMesUcondo;
