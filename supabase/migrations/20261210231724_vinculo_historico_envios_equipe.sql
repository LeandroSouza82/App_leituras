-- Associa um envio concluído ao histórico do gestor sem reatribuir o condomínio,
-- a transferência, os trabalhos, o manifesto ou os objetos de Storage.
create table equipe_interna.envios_ucondo_historico_vinculado (
  transferencia_id uuid primary key references public.transferencias_ucondo(id) on delete cascade,
  condominio_gestor_id uuid not null references public.condominios(id) on delete cascade,
  gestor_id uuid not null,
  conta_origem_id uuid not null,
  condominio_origem_id uuid not null,
  vinculado_em timestamptz not null default now(),
  check (gestor_id <> conta_origem_id and condominio_gestor_id <> condominio_origem_id)
);

alter table equipe_interna.envios_ucondo_historico_vinculado enable row level security;
revoke all on table equipe_interna.envios_ucondo_historico_vinculado from public, anon, authenticated;

create function equipe_interna.registrar_envio_ucondo_historico(
  p_transferencia_id uuid, p_condominio_gestor_id uuid
) returns void
language plpgsql set search_path = ''
as $$
declare
  pedido public.transferencias_ucondo;
  origem public.condominios;
  destino public.condominios;
  lote public.solicitacoes_lote;
begin
  select * into strict pedido from public.transferencias_ucondo where id=p_transferencia_id for share;
  select * into strict origem from public.condominios where id=pedido.condominio_id for share;
  select * into strict destino from public.condominios where id=p_condominio_gestor_id for share;
  select * into strict lote from public.solicitacoes_lote where id=pedido.solicitacao_id for share;

  if pedido.user_id is distinct from origem.user_id or origem.user_id = destino.user_id
    or not equipe_interna.equipe_e_administrador(destino.user_id)
    or not exists (
      select 1 from equipe_interna.convites cv
      where cv.administrador_id=destino.user_id and cv.aceito_por=origem.user_id and cv.aceito_em is not null
    ) then
    raise exception using errcode='42501', message='O vínculo exige um gestor e uma conta de origem com convite aceito no histórico.';
  end if;

  if lote.user_id is distinct from pedido.user_id or lote.status <> 'concluido'
    or lote.trabalhos_ids is distinct from to_jsonb(pedido.trabalhos_ids)
    or coalesce(cardinality(pedido.trabalhos_ids), 0) = 0
    or cardinality(pedido.servicos) <> cardinality(pedido.trabalhos_ids)
    or not (
      select count(*) > 0 and count(*)=count(distinct u.nome) and count(*)=destino.apartamentos
      from public.unidades u where u.condominio_id=destino.id
    )
    or exists (
      select 1 from unnest(pedido.servicos) s(servico)
      where strpos(translate(lower(coalesce(destino.tipo_leitura,'')), 'áãàâéêíóôõúç', 'aaaaeeiooouc'), lower(s.servico)) = 0
        or not exists (
          select 1 from public.automacoes_fila t
          where t.id=any(pedido.trabalhos_ids) and t.servico=s.servico
            and automacao_interna.manifesto_confirmado_ucondo(pedido, t)
        )
        or exists (
          select u.nome from public.unidades u where u.condominio_id=destino.id
          except
          select m->>'unidade' from jsonb_array_elements(pedido.manifesto) m where m->>'servico'=s.servico
        )
        or exists (
          select m->>'unidade' from jsonb_array_elements(pedido.manifesto) m where m->>'servico'=s.servico
          except
          select u.nome from public.unidades u where u.condominio_id=destino.id
        )
    ) then
    raise exception using errcode='22023', message='O envio não apresenta lote, serviços e unidades confirmados para o cadastro indicado.';
  end if;

  insert into equipe_interna.envios_ucondo_historico_vinculado (
    transferencia_id, condominio_gestor_id, gestor_id, conta_origem_id, condominio_origem_id
  ) values (pedido.id, destino.id, destino.user_id, origem.user_id, origem.id)
  on conflict (transferencia_id) do nothing;

  if not exists (select 1 from equipe_interna.envios_ucondo_historico_vinculado v
    where v.transferencia_id=pedido.id and v.condominio_gestor_id=destino.id and v.gestor_id=destino.user_id) then
    raise exception using errcode='23505', message='O envio já possui um vínculo histórico com outro cadastro.';
  end if;
end;
$$;

revoke all on function equipe_interna.registrar_envio_ucondo_historico(uuid, uuid) from public, anon, authenticated;

create function equipe_interna.pode_ler_envio_ucondo_historico(p_transferencia_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from equipe_interna.envios_ucondo_historico_vinculado v
    join public.condominios c on c.id=v.condominio_gestor_id and c.user_id=v.gestor_id
    join public.transferencias_ucondo p on p.id=v.transferencia_id and p.condominio_id=v.condominio_origem_id
      and p.user_id=v.conta_origem_id
    join public.solicitacoes_lote l on l.id=p.solicitacao_id and l.user_id=p.user_id
      and l.trabalhos_ids=to_jsonb(p.trabalhos_ids)
    where v.transferencia_id=p_transferencia_id and v.gestor_id=(select auth.uid())
      and equipe_interna.equipe_e_administrador(v.gestor_id)
      and p.status='despachada' and l.status='concluido'
  );
$$;

revoke all on function equipe_interna.pode_ler_envio_ucondo_historico(uuid) from public, anon;
grant execute on function equipe_interna.pode_ler_envio_ucondo_historico(uuid) to authenticated;

create policy central_envio_historico_vinculado_select
  on public.transferencias_ucondo for select to authenticated
  using (equipe_interna.pode_ler_envio_ucondo_historico(id));

create policy central_trabalho_historico_vinculado_select
  on public.automacoes_fila for select to authenticated
  using (plataforma='ucondo' and status='concluida' and exists (
    select 1 from public.transferencias_ucondo p
    where automacoes_fila.id=any(p.trabalhos_ids) and automacoes_fila.user_id=p.user_id
      and automacoes_fila.condominio_id=p.condominio_id
      and equipe_interna.pode_ler_envio_ucondo_historico(p.id)
  ));

create policy central_lote_historico_vinculado_select
  on public.solicitacoes_lote for select to authenticated
  using (exists (
    select 1 from public.transferencias_ucondo p
    where solicitacoes_lote.id=p.solicitacao_id and solicitacoes_lote.user_id=p.user_id
      and equipe_interna.pode_ler_envio_ucondo_historico(p.id)
  ));
