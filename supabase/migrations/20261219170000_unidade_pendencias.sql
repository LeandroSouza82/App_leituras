-- Pendências por unidade do envio ao uCondo e decisão de 1 clique no app.
-- Idempotente: pode rodar de novo sem erro e sem duplicar nada.
--
-- Fluxo:
--   1. O robô (service_role) abre uma pendência: uma unidade com problema ou,
--      com unidade_nome nulo, o lote inteiro (ex.: SESSAO_EXPIRADA).
--   2. O dono da conta decide no app com 1 clique (registrar_decisao_unidade).
--      Duplo clique ou repetição com a mesma decisão não cria um segundo comando.
--   3. O robô reserva e consome a decisão uma única vez (consumir_decisao_unidade).
--   4. A foto comprimida da pendência vale 7 dias; depois sai da tabela e o
--      caminho volta para o robô apagar no Storage (pendencias_fotos_vencidas).
--
-- Rollback: drop function public.consumir_decisao_unidade(uuid, text);
--           drop function public.registrar_decisao_unidade(uuid, text, text);
--           drop function public.pendencias_fotos_vencidas(integer);
--           drop table public.unidade_pendencias;

create table if not exists public.unidade_pendencias (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trabalho_id uuid not null references public.automacoes_fila(id) on delete cascade,
  condominio_id uuid null,
  servico text not null check (servico in ('AGUA', 'GAS', 'ENERGIA')),
  periodo text not null check (periodo ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  unidade_nome text null,
  codigo text not null check (codigo in (
    'JANELA_NAO_ABRIU', 'MODAL_DESCONHECIDO', 'FOTO_EXISTENTE', 'ARQUIVO_AUSENTE',
    'RESULTADO_INCERTO', 'LEITURA_EXISTENTE_DIVERGENTE', 'SESSAO_EXPIRADA'
  )),
  mensagem text null,
  leitura_app numeric null,
  leitura_ucondo numeric null,
  clique_executado boolean not null default false,
  foto_comprimida_path text null,
  foto_expira_em timestamptz null,
  status text not null default 'aberta' check (status in ('aberta', 'decidida', 'consumida', 'cancelada')),
  decisao text null check (decisao in ('substituir', 'manter', 'reenviar_foto', 'reautenticar', 'pular')),
  chave_decisao text null,
  decidido_por uuid null,
  decidido_em timestamptz null,
  reservado_por text null,
  consumido_em timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint unidade_pendencias_decisao_coerente check (
    (status = 'aberta' and decisao is null and consumido_em is null)
    or (status = 'decidida' and decisao is not null and consumido_em is null)
    or (status = 'consumida' and decisao is not null and consumido_em is not null)
    or (status = 'cancelada')
  )
);

alter table public.unidade_pendencias add column if not exists foto_expira_em timestamptz null;
alter table public.unidade_pendencias add column if not exists consumido_em timestamptz null;
alter table public.unidade_pendencias add column if not exists clique_executado boolean not null default false;

-- Uma pendência viva por trabalho + unidade + motivo (o robô não duplica ao repetir).
create unique index if not exists unidade_pendencias_viva_unica
  on public.unidade_pendencias (trabalho_id, coalesce(unidade_nome, ''), codigo)
  where status in ('aberta', 'decidida');
create index if not exists unidade_pendencias_user_status
  on public.unidade_pendencias (user_id, status, created_at desc);
create index if not exists unidade_pendencias_trabalho
  on public.unidade_pendencias (trabalho_id);
create index if not exists unidade_pendencias_foto_vencida
  on public.unidade_pendencias (foto_expira_em) where foto_comprimida_path is not null;

-- Foto comprimida: no máximo 7 dias a partir de quando é gravada.
create or replace function public.unidade_pendencias_antes_gravar()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if new.foto_comprimida_path is null then
    new.foto_expira_em := null;
  elsif tg_op = 'INSERT' or new.foto_comprimida_path is distinct from old.foto_comprimida_path
      or new.foto_expira_em is null or new.foto_expira_em > now() + interval '7 days' then
    new.foto_expira_em := now() + interval '7 days';
  end if;
  return new;
end $$;

drop trigger if exists unidade_pendencias_antes_gravar on public.unidade_pendencias;
create trigger unidade_pendencias_antes_gravar
  before insert or update on public.unidade_pendencias
  for each row execute function public.unidade_pendencias_antes_gravar();

-- RLS: o dono vê e decide; o convidado da equipe só acompanha; o robô usa service_role.
alter table public.unidade_pendencias enable row level security;

drop policy if exists unidade_pendencias_dono_select on public.unidade_pendencias;
create policy unidade_pendencias_dono_select on public.unidade_pendencias
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists unidade_pendencias_equipe_select on public.unidade_pendencias;
create policy unidade_pendencias_equipe_select on public.unidade_pendencias
  for select to authenticated
  using (condominio_id is not null and equipe_interna.equipe_pode_acessar(condominio_id));

revoke all on table public.unidade_pendencias from public, anon, authenticated;
grant select on table public.unidade_pendencias to authenticated;
grant select, insert, update, delete on table public.unidade_pendencias to service_role;

-- Decisão de 1 clique (app). Atômica e idempotente.
create or replace function public.registrar_decisao_unidade(
  p_pendencia_id uuid, p_decisao text, p_chave text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  p public.unidade_pendencias%rowtype;
  permitidas text[];
begin
  if uid is null then
    raise exception using errcode = '42501', message = 'Entre na conta para decidir a pendência.';
  end if;
  select * into p from public.unidade_pendencias where id = p_pendencia_id for update;
  if not found or p.user_id is distinct from uid then
    raise exception using errcode = '42501', message = 'Pendência não encontrada nesta conta.';
  end if;

  permitidas := case p.codigo
    -- Trocar uma leitura já lançada exige importação complementar: fica para um passo próprio.
    when 'LEITURA_EXISTENTE_DIVERGENTE' then array['manter', 'pular']
    when 'FOTO_EXISTENTE' then array['substituir', 'manter', 'pular']
    when 'ARQUIVO_AUSENTE' then array['reenviar_foto', 'pular']
    when 'JANELA_NAO_ABRIU' then array['reenviar_foto', 'pular']
    when 'MODAL_DESCONHECIDO' then array['reenviar_foto', 'pular']
    when 'RESULTADO_INCERTO' then array['manter', 'reenviar_foto', 'pular']
    when 'SESSAO_EXPIRADA' then array['reautenticar']
    else array[]::text[] end;
  if not (p_decisao = any(permitidas)) then
    raise exception using errcode = '22023', message = 'Essa ação não vale para esta pendência.';
  end if;

  if p.status <> 'aberta' then
    -- Duplo clique ou nova tentativa com a mesma decisão: devolve o que já existe.
    if p.decisao = p_decisao then
      return jsonb_build_object('id', p.id, 'status', p.status, 'decisao', p.decisao, 'repetida', true);
    end if;
    raise exception using errcode = '40001', message = 'Esta pendência já foi decidida de outra forma.';
  end if;

  update public.unidade_pendencias
     set status = 'decidida', decisao = p_decisao, chave_decisao = p_chave,
         decidido_por = uid, decidido_em = now()
   where id = p.id;
  return jsonb_build_object('id', p.id, 'status', 'decidida', 'decisao', p_decisao, 'repetida', false);
end $$;

-- O robô consome a decisão uma única vez.
create or replace function public.consumir_decisao_unidade(p_pendencia_id uuid, p_worker_id text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.unidade_pendencias%rowtype;
begin
  update public.unidade_pendencias
     set status = 'consumida', consumido_em = now(), reservado_por = p_worker_id
   where id = p_pendencia_id and status = 'decidida'
  returning * into p;
  if not found then
    return jsonb_build_object('id', p_pendencia_id, 'consumida', false);
  end if;
  return jsonb_build_object('id', p.id, 'consumida', true, 'decisao', p.decisao,
    'trabalho_id', p.trabalho_id, 'unidade_nome', p.unidade_nome, 'codigo', p.codigo);
end $$;

-- Fotos vencidas (7 dias): tira da tabela e devolve os caminhos para o robô apagar no Storage.
create or replace function public.pendencias_fotos_vencidas(p_limite integer default 200)
returns table (pendencia_id uuid, foto_path text)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with vencidas as (
    select u.id, u.foto_comprimida_path
      from public.unidade_pendencias u
     where u.foto_comprimida_path is not null and u.foto_expira_em <= now()
     order by u.foto_expira_em
     limit greatest(1, least(coalesce(p_limite, 200), 1000))
     for update skip locked
  )
  update public.unidade_pendencias u
     set foto_comprimida_path = null
    from vencidas v
   where u.id = v.id
  returning u.id, v.foto_comprimida_path;
end $$;

revoke all on function public.registrar_decisao_unidade(uuid, text, text) from public, anon;
grant execute on function public.registrar_decisao_unidade(uuid, text, text) to authenticated, service_role;
revoke all on function public.consumir_decisao_unidade(uuid, text) from public, anon, authenticated;
grant execute on function public.consumir_decisao_unidade(uuid, text) to service_role;
revoke all on function public.pendencias_fotos_vencidas(integer) from public, anon, authenticated;
grant execute on function public.pendencias_fotos_vencidas(integer) to service_role;
revoke all on function public.unidade_pendencias_antes_gravar() from public, anon, authenticated;
