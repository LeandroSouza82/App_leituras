import { useState } from 'react';
import { supabase } from '../../services/supabase';
import './Equipes.css';

export default function AceitarConvite({ token, email, contaGoogle, onClose, onLogout }) {
  const [estado, setEstado] = useState('');
  const [ocupado, setOcupado] = useState(false);

  async function aceitar() {
    if (!contaGoogle || ocupado) return;
    setOcupado(true);
    try {
      const { data, error } = await supabase.rpc('equipe_aceitar_convite', { p_token: token });
      if (!error && data === 'aceito') {
        onClose(true);
        return;
      }
      setEstado(!error && ['invalido', 'conta_incorreta'].includes(data) ? data : 'erro');
    } catch {
      setEstado('erro');
    } finally {
      setOcupado(false);
    }
  }

  return (
    <main className="convite-pagina">
      <section className="convite-cartao" aria-labelledby="aceitar-convite">
        <h1 id="aceitar-convite">Convite para a equipe</h1>
        {contaGoogle ? (
          <>
            <p>Confira a conta Google que vai receber o acesso.</p>
            <p><strong>{email}</strong></p>
          </>
        ) : (
          <div className="convite-aviso" role="status">
            <strong>Este convite exige entrar com o Google.</strong>
            <p>Você entrou com e-mail e senha{email ? <> (<strong>{email}</strong>)</> : null}. Toque em <strong>Sair e entrar com o Google</strong> e escolha o seu Gmail. O convite continua guardado neste aparelho.</p>
          </div>
        )}
        {estado && <p role="alert">{{
          invalido: 'Este convite é inválido, expirou, foi cancelado ou já foi usado por outra conta. Peça um novo link ao gestor.',
          conta_incorreta: 'Esta conta não tem um Gmail verificado. Toque em Sair e entrar com o Google e escolha o seu Gmail.',
          erro: 'Não foi possível aceitar o convite agora. Confira a conexão e tente de novo.',
        }[estado]}</p>}
        {contaGoogle && estado !== 'invalido' && (
          <button type="button" className="equipes-primario" disabled={ocupado} onClick={aceitar}>
            {ocupado ? 'Aceitando…' : 'Aceitar convite'}
          </button>
        )}
        <div className="equipes-acoes">
          <button
            type="button"
            className={contaGoogle && estado !== 'conta_incorreta' ? 'equipes-secundario' : 'equipes-primario'}
            disabled={ocupado}
            onClick={onLogout}
          >
            {contaGoogle && estado !== 'conta_incorreta' ? 'Trocar de conta' : 'Sair e entrar com o Google'}
          </button>
          <button type="button" className="equipes-secundario" disabled={ocupado} onClick={() => onClose(false)}>Fechar</button>
        </div>
      </section>
    </main>
  );
}
