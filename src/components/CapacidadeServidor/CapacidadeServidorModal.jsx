import React, { useCallback, useEffect, useState } from 'react';
import { X, RefreshCw, Loader2, Image as ImageIcon, Database, AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import { buscarCapacidadeServidor } from '../../services/capacidadeServidorService.js';
import { avaliarCapacidade, mensagemNivel } from '../../utils/capacidadeServidor.js';
import { formatarBytes } from '../../services/limpezaFotosCore.js';
import { rotuloMesCurto } from '../../utils/lotesOfflineUtils.js';
import './CapacidadeServidor.css';

const CORES = { ok: '#10b981', atencao: '#f59e0b', critico: '#ef4444' };

// Medidor em meio-círculo (tipo relógio).
const Medidor = ({ titulo, icone: Icone, uso }) => {
  const raio = 52;
  const comprimento = Math.PI * raio;
  const preenchido = (Math.min(100, uso.pct) / 100) * comprimento;
  return (
    <div className="cap-medidor">
      <svg viewBox="0 0 128 76" className="cap-medidor-svg" aria-hidden="true">
        <path d="M 12 68 A 52 52 0 0 1 116 68" fill="none" stroke="#e2e8f0" strokeWidth="12" strokeLinecap="round" />
        <path d="M 12 68 A 52 52 0 0 1 116 68" fill="none" stroke={CORES[uso.nivel]} strokeWidth="12" strokeLinecap="round"
          strokeDasharray={`${preenchido} ${comprimento}`} />
      </svg>
      <div className="cap-medidor-valor" style={{ color: CORES[uso.nivel] }}>{uso.pct.toLocaleString('pt-BR')}%</div>
      <div className="cap-medidor-titulo"><Icone size={14} /> {titulo}</div>
      <div className="cap-medidor-detalhe">{formatarBytes(uso.usado)} de {formatarBytes(uso.limite)}</div>
    </div>
  );
};

const dataHora = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
};

const CapacidadeServidorModal = ({ isOpen, onClose }) => {
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro('');
    try {
      setDados(avaliarCapacidade(await buscarCapacidadeServidor()));
    } catch (e) {
      setErro(/Failed to fetch|network/i.test(String(e?.message)) ? 'Sem internet agora. Tente de novo.' : (e?.message || 'Não foi possível consultar o servidor.'));
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => { if (isOpen) carregar(); }, [isOpen, carregar]);

  if (!isOpen) return null;

  return (
    <div className="cap-overlay" onClick={onClose}>
      <div className="cap-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Capacidade do servidor">
        <div className="cap-cabecalho">
          <h3>Capacidade do servidor</h3>
          <div className="cap-acoes">
            <button type="button" onClick={carregar} disabled={carregando} aria-label="Atualizar"><RefreshCw size={18} className={carregando ? 'spin' : ''} /></button>
            <button type="button" onClick={onClose} aria-label="Fechar"><X size={20} /></button>
          </div>
        </div>

        {erro && <div className="cap-erro">{erro}</div>}
        {!dados && carregando && <div className="cap-carregando"><Loader2 size={28} className="spin" /></div>}

        {dados && (
          <>
            <div className={`cap-status cap-status-${dados.piorNivel}`}>
              {dados.piorNivel === 'ok' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
              <span>{mensagemNivel[dados.piorNivel]}</span>
            </div>

            <div className="cap-medidores">
              <Medidor titulo="Fotos (nuvem)" icone={ImageIcon} uso={dados.fotos} />
              <Medidor titulo="Banco de dados" icone={Database} uso={dados.banco} />
            </div>

            <ul className="cap-linhas">
              <li><span>Fotos na nuvem agora</span><strong>{dados.fotosNaNuvem.toLocaleString('pt-BR')}</strong></li>
              <li><span>Entraram nos últimos 30 dias</span><strong>{formatarBytes(dados.entrada30Dias)}</strong></li>
              <li><span>Aguardando envio ao uCondo</span><strong>{dados.aguardandoEnvio.toLocaleString('pt-BR')} fotos</strong></li>
              <li><span><Trash2 size={13} /> Limpeza automática (total)</span><strong>{dados.limpeza.fotos.toLocaleString('pt-BR')} fotos · {formatarBytes(dados.limpeza.bytes)}</strong></li>
              <li><span>Última limpeza</span><strong>{dataHora(dados.limpeza.ultima)}</strong></li>
            </ul>

            <div className="cap-secao">
              <h4>Sem envio ao uCondo há mais de 15 dias</h4>
              {dados.semEnvio.length === 0 ? (
                <p className="cap-vazio">Nenhum condomínio. Tudo enviado em dia.</p>
              ) : (
                <ul className="cap-pendentes">
                  {dados.semEnvio.map((p) => (
                    <li key={`${p.condominio}|${p.servico}|${p.mes}`}>
                      <strong>{p.condominio}</strong>
                      <span>{p.servico === 'AGUA' ? 'Água' : p.servico === 'GAS' ? 'Gás' : 'Energia'} · {rotuloMesCurto(p.mes)} · {p.fotos} foto(s)</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="cap-dica">Essas fotos não saem da nuvem até o envio ser confirmado. Muitas paradas aqui enchem o espaço.</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default CapacidadeServidorModal;
