-- Equipes: leituras feitas por convidados seguem para o uCondo pela conta gestora.
--
-- O AutoFast (AWS e PC) e a fila do servidor trabalham sempre pela conta dona do
-- condomínio (a gestora). Até aqui, o manifesto só aceitava leituras dessa conta,
-- então um condomínio lido por um convidado nunca ficava pronto para envio.
--
-- Esta migração:
-- 1. inclui no manifesto as leituras gravadas para o condomínio (condominio_id),
--    de qualquer membro que tinha acesso no momento da gravação (o gatilho
--    equipe_validar_leitura e as políticas já garantem isso);
-- 2. cria equipe_solicitar_transferencia_ucondo: o convidado pede o envio e o
--    pedido nasce na conta gestora (user_id = dono), com solicitado_por = convidado;
-- 3. deixa o convidado acompanhar, continuar e retomar envios dos condomínios
--    compartilhados com ele;
-- 4. libera ao worker de PC a leitura das leituras da equipe nos condomínios da conta.
--
-- Nada muda para quem não usa Equipes: leituras antigas sem condominio_id continuam
-- casando pelo nome, só para a própria conta, como antes.



alter table public.transferencias_ucondo
  add column if not exists solicitado_por uuid references auth.users(id) on delete set null;

-- Troca um trecho exato de uma função existente e falha se o trecho não existir,
-- para não aplicar a migração sobre uma versão diferente da esperada.
create function pg_temp.trocar_trecho(p_funcao regprocedure, p_trechos text[][])
returns void language plpgsql as $troca$
declare
  v_def text := pg_get_functiondef(p_funcao);
  i integer;
begin
  for i in 1 .. array_length(p_trechos, 1) loop
    if position(p_trechos[i][1] in v_def) = 0 then
      raise exception 'Trecho esperado não encontrado em %: %', p_funcao, p_trechos[i][1];
    end if;
    v_def := replace(v_def, p_trechos[i][1], p_trechos[i][2]);
  end loop;
  execute v_def;
end;
$troca$;

-- 1. Manifesto: leituras do condomínio feitas pela equipe + legado da própria conta.
select pg_temp.trocar_trecho('public.manifesto_transferencia_ucondo(uuid,uuid,text,text[])', array[[
  'where d.leiturista_id=p_user_id and d.condominio_nome=cond.nome',
  'where (d.condominio_id=cond.id or (d.condominio_id is null and d.leiturista_id=p_user_id and d.condominio_nome=cond.nome))'
]]);

-- 2. Pedido de envio feito pelo convidado, registrado na conta gestora.
create function equipe_interna.equipe_solicitar_transferencia_ucondo(
  p_condominio_id uuid, p_periodo text, p_servicos text[], p_leituras_ids uuid[])
returns public.transferencias_ucondo
language plpgsql security definer set search_path = ''
as $$
declare
  v_leiturista uuid := auth.uid();
  v_dono uuid;
  v_dados jsonb;
  v_assinatura text;
  v_servicos text[];
  v_minhas uuid[];
  v_resposta public.transferencias_ucondo%rowtype;
begin
  if v_leiturista is null then
    raise exception using errcode = '42501', message = 'Entre novamente na sua conta.';
  end if;
  select c.user_id into v_dono from public.condominios c where c.id = p_condominio_id;
  if v_dono is null or v_dono = v_leiturista
    or not equipe_interna.equipe_e_administrador(v_dono)
    or not equipe_interna.equipe_pode_acessar(p_condominio_id) then
    raise exception using errcode = '42501', message = 'Condomínio compartilhado indisponível para esta conta.';
  end if;

  -- Mesma trava por conta usada por solicitar_transferencia_ucondo e pelo despacho.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_dono::text, 0));
  select array_agg(s order by s) into v_servicos from unnest(p_servicos) s;
  v_dados := public.manifesto_transferencia_ucondo(v_dono, p_condominio_id, p_periodo, v_servicos);

  -- O aparelho do convidado só enxerga as próprias leituras. Ele confirma que elas
  -- são exatamente as que entraram no manifesto; as dos outros membros e da conta
  -- gestora foram conferidas pelo servidor ao montar o manifesto.
  select coalesce(array_agg(d.id order by d.id), '{}'::uuid[]) into v_minhas
  from public.leituras_detalhes d
  where d.leiturista_id = v_leiturista
    and d.id in (select (e->>'id')::uuid from jsonb_array_elements(v_dados) e);
  if p_leituras_ids is null or cardinality(p_leituras_ids) <> cardinality(v_minhas)
    or not p_leituras_ids @> v_minhas or not v_minhas @> p_leituras_ids then
    raise exception using errcode = '22023',
      message = 'Os dados do aplicativo diferem dos dados sincronizados. Atualize e confira antes de enviar.';
  end if;

  v_assinatura := md5(v_dados::text);
  select * into v_resposta from public.transferencias_ucondo
    where user_id = v_dono and condominio_id = p_condominio_id
      and periodo = p_periodo and assinatura = v_assinatura;
  if found then
    -- Mesma regra de solicitar_transferencia_ucondo: só refaz o pedido quando o
    -- erro comprovadamente aconteceu antes de abrir o uCondo (nome oficial ausente).
    if v_resposta.status = 'despachada' and cardinality(v_resposta.trabalhos_ids) > 0
      and (select count(*) from public.automacoes_fila j where j.id = any(v_resposta.trabalhos_ids)
        and j.user_id = v_dono and j.status = 'erro' and coalesce(j.unidades_processadas, 0) = 0
        and j.erro_mensagem like '%Condomínio sem nome oficial válido configurado para o uCondo.%')
          = cardinality(v_resposta.trabalhos_ids)
      and exists (select 1 from public.solicitacoes_lote l
        where l.id = v_resposta.solicitacao_id and l.status = 'erro') then
      update public.transferencias_ucondo set status = 'aguardando', solicitacao_id = null,
        trabalhos_ids = '{}'::uuid[], mensagem = null
        where id = v_resposta.id returning * into v_resposta;
    end if;
    return v_resposta;
  end if;

  insert into public.transferencias_ucondo
    (user_id, condominio_id, condominio_nome, periodo, servicos, manifesto, assinatura, solicitado_por)
  select v_dono, c.id, c.nome, p_periodo, v_servicos, v_dados, v_assinatura, v_leiturista
  from public.condominios c where c.id = p_condominio_id and c.user_id = v_dono
  returning * into v_resposta;
  return v_resposta;
end;
$$;

create function public.equipe_solicitar_transferencia_ucondo(
  p_condominio_id uuid, p_periodo text, p_servicos text[], p_leituras_ids uuid[])
returns public.transferencias_ucondo language sql set search_path = ''
as $$ select * from equipe_interna.equipe_solicitar_transferencia_ucondo(p_condominio_id, p_periodo, p_servicos, p_leituras_ids); $$;

revoke all on function equipe_interna.equipe_solicitar_transferencia_ucondo(uuid, text, text[], uuid[]),
  public.equipe_solicitar_transferencia_ucondo(uuid, text, text[], uuid[]) from public, anon, authenticated;
grant execute on function equipe_interna.equipe_solicitar_transferencia_ucondo(uuid, text, text[], uuid[]),
  public.equipe_solicitar_transferencia_ucondo(uuid, text, text[], uuid[]) to authenticated;

-- 3. Acompanhamento pelo convidado (somente leitura; inserir continua só pela RPC).
create policy transferencias_equipe_select on public.transferencias_ucondo
  for select to authenticated
  using (equipe_interna.equipe_pode_acessar(condominio_id));

select pg_temp.trocar_trecho('public.confirmacoes_envios_ucondo(uuid[])', array[[
  'where p.user_id = auth.uid() and p.id',
  'where (p.user_id = auth.uid() or equipe_interna.equipe_pode_acessar(p.condominio_id)) and p.id'
]]);
select pg_temp.trocar_trecho('public.confirmacoes_envios_ucondo_v2(uuid[])', array[[
  'where p.user_id = auth.uid() and p.id',
  'where (p.user_id = auth.uid() or equipe_interna.equipe_pode_acessar(p.condominio_id)) and p.id'
]]);
select pg_temp.trocar_trecho('public.envios_ucondo_continuaveis(uuid[])', array[[
  'where p.user_id = auth.uid() and p.id',
  'where (p.user_id = auth.uid() or equipe_interna.equipe_pode_acessar(p.condominio_id)) and p.id'
]]);
select pg_temp.trocar_trecho('public.trabalhos_continuaveis_ucondo(uuid)', array[[
  'where p.id = p_transferencia_id and p.user_id = auth.uid() and',
  'where p.id = p_transferencia_id and (p.user_id = auth.uid() or equipe_interna.equipe_pode_acessar(p.condominio_id)) and'
]]);

-- Continuar e retomar: o convidado age sobre o envio da conta gestora. A partir da
-- resolução do dono, todas as travas e conferências seguem as da conta gestora.
select pg_temp.trocar_trecho('public.continuar_transferencia_ucondo(uuid)', array[
  ['  pedido public.transferencias_ucondo%rowtype;',
   E'  pedido public.transferencias_ucondo%rowtype;\n  dono uuid;'],
  [E'  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 0));\n  select * into pedido from public.transferencias_ucondo\n    where id = p_transferencia_id and user_id = uid for update;',
   E'  select p.user_id into dono from public.transferencias_ucondo p\n    where p.id = p_transferencia_id\n      and (p.user_id = uid or equipe_interna.equipe_pode_acessar(p.condominio_id));\n  if dono is null then\n    raise exception using errcode = ''42501'', message = ''Envio não disponível nesta conta.'';\n  end if;\n  uid := dono;\n\n  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 0));\n  select * into pedido from public.transferencias_ucondo\n    where id = p_transferencia_id and user_id = uid for update;']
]);
select pg_temp.trocar_trecho('public.retomar_transferencia_ucondo(uuid)', array[
  ['  pedido public.transferencias_ucondo%rowtype;',
   E'  pedido public.transferencias_ucondo%rowtype;\n  dono uuid;'],
  [E'  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 0));\n  select * into pedido from public.transferencias_ucondo\n    where id = p_transferencia_id and user_id = uid for update;',
   E'  select p.user_id into dono from public.transferencias_ucondo p\n    where p.id = p_transferencia_id\n      and (p.user_id = uid or equipe_interna.equipe_pode_acessar(p.condominio_id));\n  if dono is null then\n    raise exception using errcode=''42501'', message=''Envio não disponível nesta conta.'';\n  end if;\n  uid := dono;\n\n  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 0));\n  select * into pedido from public.transferencias_ucondo\n    where id = p_transferencia_id and user_id = uid for update;']
]);

-- 4. Worker de PC: lê também as leituras da equipe dos condomínios da conta (só leitura;
--    o worker não grava em leituras_detalhes).
select pg_temp.trocar_trecho('public.operar_worker_desktop(uuid,text,uuid,jsonb)', array[[
  $t$when 'leituras_detalhes' then format('t.leiturista_id=%L::uuid',p_user_id)$t$,
  $t$when 'leituras_detalhes' then format('(t.leiturista_id=%L::uuid or exists(select 1 from public.condominios c where c.id=t.condominio_id and c.user_id=%L::uuid))',p_user_id,p_user_id)$t$
]]);


