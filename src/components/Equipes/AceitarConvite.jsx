import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../services/supabase';
import { buscarConfigVersao } from '../../services/versaoAppService';
import { BotaoBaixarVersao, lerCodigoVersaoInstalada } from '../AtualizacaoApp/VerificadorVersao';
import './Equipes.css';

const ESTADOS_CONHECIDOS = ['invalido', 'conta_incorreta', 'atualizar_app'];

// A rota v2 recebe a versão do app; o servidor recusa versões abaixo da mínima sem gastar o convite.
// Se o servidor ainda não tiver a v2, usa a rota antiga.
async function aceitarNoServidor(token) {
  const versao = await lerCodigoVersaoInstalada();
  const v2 = await supabase.rpc('equipe_aceitar_convite_v2', { p_token: token, p_versao_codigo: versao });
  if (v2.error?.code !== 'PGRST202') return v2;
  return supabase.rpc('equipe_aceitar_convite', { p_token: token });
}

export default function AceitarConvite({ token, email, contaGoogle, onClose, onLogout }) {
  const [estado, setEstado] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [configVersao, setConfigVersao] = useState(null);
  const tentouSozinho = useRef(false);

  async function aceitar() {
    if (!contaGoogle || ocupado) return;
    setOcupado(true);
    try {
      const { data, error } = await aceitarNoServidor(token);
      if (!error && data === 'aceito') {
        onClose(true);
        return;
      }
      if (!error && data === 'atualizar_app') setConfigVersao(await buscarConfigVersao(supabase));
      setEstado(!error && ESTADOS_CONHECIDOS.includes(data) ? data : 'erro');
    } catch {
      setEstado('erro');
    } finally {
      setOcupado(false);
    }
  }

  // Tocar no link do convite já é o aceite: com o Gmail conectado, aceita sem outro toque.
  // Uma tentativa só; se falhar, a pessoa vê a mensagem e o botão para tentar de novo.
  useEffect(() => {
    if (!contaGoogle || tentouSozinho.current) return;
    tentouSozinho.current = true;
    aceitar();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contaGoogle]);

  return (
    <main className="convite-pagina">
      <section className="convite-cartao" aria-labelledby="aceitar-convite">
        <h1 id="aceitar-convite">Convite para a equipe</h1>
        {contaGoogle ? (
          <>
            <p>{ocupado ? 'Entrando na equipe com a conta:' : 'Conta Google que vai receber o acesso:'}</p>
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
          atualizar_app: `Esta versão do Fast Leituras é antiga para entrar na equipe. Baixe a versão ${configVersao?.nome || 'mais nova'} e instale por cima, sem desinstalar: suas leituras e fotos não são apagadas. O convite continua guardado; depois de atualizar, abra o app e toque em Aceitar convite.`,
        }[estado]}</p>}
        {estado === 'atualizar_app' && configVersao && <BotaoBaixarVersao config={configVersao} />}
        {contaGoogle && !['invalido', 'atualizar_app'].includes(estado) && (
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
