-- Intenção e conclusão verificada têm ciclos próprios. Registros antigos não são recalculados em massa.
alter table public.leituras
  add column if not exists conclusao_solicitada_em timestamptz,
  add column if not exists conclusao_solicitada_por uuid references auth.users(id) on delete set null;

create or replace function equipe_interna.conclusao_ucondo_comprovada(p_condominio uuid, p_mes text)
returns boolean
language sql volatile set search_path = ''
as $$
  with cadastro as (
    select c.id, c.user_id, c.apartamentos,
      translate(lower(btrim(coalesce(c.tipo_leitura, ''))), 'áàãâäéêíóôõúç', 'aaaaaeeiooouc') tipo
    from public.condominios c where c.id = p_condominio
  ), servicos as (
    select v.servico from cadastro c
    cross join (values ('AGUA', 'agua'), ('GAS', 'gas'), ('ENERGIA', 'energia')) v(servico, termo)
    where strpos(c.tipo, v.termo) > 0 or (c.tipo = '' and v.servico in ('AGUA', 'GAS'))
  ), unidades as (
    select u.nome from public.unidades u where u.condominio_id = p_condominio
  ), confirmadas as (
    select t.servico, m->>'unidade' unidade
    from cadastro c
    join public.transferencias_ucondo p on p.condominio_id = c.id and p.user_id = c.user_id and p.periodo = p_mes
    join public.automacoes_fila t on t.id = any(p.trabalhos_ids)
    cross join lateral jsonb_array_elements(p.manifesto) m
    join public.leituras_detalhes d on d.id::text = m->>'id'
      and d.condominio_id = p.condominio_id and d.servico = t.servico and d.unidade_id = m->>'unidade'
    where automacao_interna.manifesto_confirmado_ucondo(p, t) and m->>'servico' = t.servico
      and to_char(d.data_leitura at time zone 'America/Sao_Paulo', 'YYYY-MM') = p_mes
      and to_jsonb(d.leitura_atual) = m->'leitura_atual'
      and (m->>'sem_medidor' = 'true' or d.foto_url = m->>'foto_url' or exists (
        select 1 from automacao_interna.fotos_removidas_nuvem fr
        where d.foto_url is null and fr.leitura_id = d.id and fr.caminho = m->>'foto_url'
          and fr.servico = t.servico and fr.mes_foto = p_mes
      ))
      and not exists (
        select 1 from public.leituras_detalhes atual
        where atual.condominio_id = d.condominio_id and atual.unidade_id = d.unidade_id
          and atual.servico = d.servico and atual.id <> d.id
          and to_char(atual.data_leitura at time zone 'America/Sao_Paulo', 'YYYY-MM') = p_mes
          and atual.data_leitura >= d.data_leitura
          and (atual.leitura_atual is distinct from d.leitura_atual or atual.foto_url is distinct from d.foto_url)
      )
  )
  select exists (select 1 from servicos) and exists (select 1 from unidades)
    and (select count(*) = count(distinct nome) and count(*) = (select apartamentos from cadastro) from unidades)
    and not exists (
      select s.servico, u.nome from servicos s cross join unidades u
      except
      select cf.servico, cf.unidade from confirmadas cf
    );
$$;

create or replace function equipe_interna.proteger_conclusao_ucondo()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id or new.condominio_id is distinct from old.condominio_id
      or new.mes_referencia is distinct from old.mes_referencia then
      raise exception using errcode = '22023', message = 'O vínculo da leitura do mês é fixo.';
    end if;
    -- Preserva a conclusão legada até que alguém intervenha naquele mês.
    if old.concluido and old.conclusao_solicitada_em is null
      and new.conclusao_solicitada_em is null and new.concluido then
      return old;
    end if;
  end if;

  if new.mes_referencia is null or new.mes_referencia !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception using errcode = '22023', message = 'Confira o mês de coleta.';
  end if;

  if new.conclusao_solicitada_em is null and new.concluido then
    new.conclusao_solicitada_em := now();
  end if;
  if new.conclusao_solicitada_em is null then
    new.conclusao_solicitada_por := null;
  elsif tg_op = 'INSERT' or new.conclusao_solicitada_em is distinct from old.conclusao_solicitada_em
    or new.conclusao_solicitada_por is distinct from old.conclusao_solicitada_por then
    new.conclusao_solicitada_em := now();
    new.conclusao_solicitada_por := auth.uid();
  end if;

  new.concluido := new.conclusao_solicitada_em is not null
    and equipe_interna.conclusao_ucondo_comprovada(new.condominio_id, new.mes_referencia);
  if new.concluido then
    new.data_conclusao := case when tg_op = 'UPDATE' and old.concluido then old.data_conclusao else now() end;
    new.concluido_por := new.conclusao_solicitada_por;
  else
    new.data_conclusao := null;
    new.concluido_por := null;
  end if;
  return new;
end;
$$;

create trigger proteger_conclusao_ucondo
before insert or update on public.leituras
for each row execute function equipe_interna.proteger_conclusao_ucondo();

create or replace function equipe_interna.equipe_status_leitura(p_condominio_id uuid, p_mes text, p_concluido boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_dono uuid;
begin
  if not equipe_interna.equipe_pode_acessar(p_condominio_id) then
    raise exception using errcode = '42501', message = 'Esse condomínio não está disponível para sua conta.';
  end if;
  select c.user_id into strict v_dono from public.condominios c where c.id = p_condominio_id;
  insert into public.leituras (condominio_id, user_id, mes_referencia, concluido, conclusao_solicitada_em, conclusao_solicitada_por)
  values (p_condominio_id, v_dono, p_mes, false, case when p_concluido then now() end,
    case when p_concluido then auth.uid() end)
  on conflict (condominio_id, mes_referencia) do update
  set concluido = false, conclusao_solicitada_em = excluded.conclusao_solicitada_em,
      conclusao_solicitada_por = excluded.conclusao_solicitada_por;
end;
$$;

create or replace function public.equipe_definir_conclusao_ucondo(p_condominio_id uuid, p_mes text, p_solicitada boolean)
returns jsonb language plpgsql set search_path = ''
as $$
declare v_estado jsonb;
begin
  perform equipe_interna.equipe_status_leitura(p_condominio_id, p_mes, p_solicitada);
  select jsonb_build_object('concluido', l.concluido, 'solicitada', l.conclusao_solicitada_em is not null)
    into v_estado
  from public.leituras l where l.condominio_id = p_condominio_id and l.mes_referencia = p_mes;
  return v_estado;
end;
$$;

revoke all on function public.equipe_definir_conclusao_ucondo(uuid, text, boolean) from public, anon;
grant execute on function public.equipe_definir_conclusao_ucondo(uuid, text, boolean) to authenticated;

create or replace function equipe_interna.revalidar_conclusao_ucondo(p_condominio uuid, p_mes text)
returns void language sql volatile security definer set search_path = ''
as $$
  update public.leituras l set conclusao_solicitada_em = l.conclusao_solicitada_em
  where l.condominio_id = p_condominio and (p_mes is null or l.mes_referencia = p_mes)
    and l.conclusao_solicitada_em is not null;
$$;

create or replace function equipe_interna.revalidar_conclusao_trabalho_ucondo()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.plataforma = 'ucondo' and old.status = 'concluida' then
    perform equipe_interna.revalidar_conclusao_ucondo(old.condominio_id, coalesce(old.periodo_coleta, old.periodo));
  elsif tg_op in ('UPDATE', 'INSERT') and new.plataforma = 'ucondo' and new.status = 'concluida' then
    perform equipe_interna.revalidar_conclusao_ucondo(new.condominio_id, coalesce(new.periodo_coleta, new.periodo));
  end if;
  return null;
end;
$$;

create trigger revalidar_conclusao_trabalho_ucondo
after insert or update of status, resultado_mensagem, finalizado_em, sucessos, erros, pendencias or delete on public.automacoes_fila
for each row execute function equipe_interna.revalidar_conclusao_trabalho_ucondo();

create or replace function equipe_interna.revalidar_conclusao_coleta_ucondo()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_mes text;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_mes := to_char(old.data_leitura at time zone 'America/Sao_Paulo', 'YYYY-MM');
    perform equipe_interna.revalidar_conclusao_ucondo(old.condominio_id, v_mes);
  end if;
  if tg_op in ('UPDATE', 'INSERT') and (tg_op <> 'UPDATE' or new.condominio_id is distinct from old.condominio_id
    or to_char(new.data_leitura at time zone 'America/Sao_Paulo', 'YYYY-MM') is distinct from v_mes) then
    perform equipe_interna.revalidar_conclusao_ucondo(new.condominio_id,
      to_char(new.data_leitura at time zone 'America/Sao_Paulo', 'YYYY-MM'));
  end if;
  return null;
end;
$$;

create trigger revalidar_conclusao_coleta_ucondo
after insert or update of leitura_atual, foto_url, data_leitura, condominio_id, unidade_id, servico or delete on public.leituras_detalhes
for each row execute function equipe_interna.revalidar_conclusao_coleta_ucondo();

create or replace function equipe_interna.equipe_conclusoes_ucondo(p_mes text)
returns table(condominio_id uuid, concluido boolean, solicitada boolean, concluido_por uuid)
language sql volatile security definer set search_path = ''
as $$
  select l.condominio_id,
    l.concluido and (l.conclusao_solicitada_em is not null
      or l.mes_referencia < to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM')
      or equipe_interna.conclusao_ucondo_comprovada(l.condominio_id, l.mes_referencia)),
    l.conclusao_solicitada_em is not null or l.concluido, l.concluido_por
  from public.leituras l
  where l.mes_referencia = p_mes and equipe_interna.equipe_pode_acessar(l.condominio_id);
$$;

create or replace function public.equipe_conclusoes_ucondo(p_mes text)
returns table(condominio_id uuid, concluido boolean, solicitada boolean, concluido_por uuid)
language sql volatile set search_path = ''
as $$ select * from equipe_interna.equipe_conclusoes_ucondo(p_mes); $$;

revoke all on function equipe_interna.conclusao_ucondo_comprovada(uuid, text),
  equipe_interna.proteger_conclusao_ucondo(), equipe_interna.revalidar_conclusao_ucondo(uuid, text),
  equipe_interna.revalidar_conclusao_trabalho_ucondo(), equipe_interna.revalidar_conclusao_coleta_ucondo()
  from public, anon, authenticated;
revoke all on function equipe_interna.equipe_conclusoes_ucondo(text), public.equipe_conclusoes_ucondo(text) from public, anon;
grant execute on function equipe_interna.equipe_conclusoes_ucondo(text), public.equipe_conclusoes_ucondo(text) to authenticated;
