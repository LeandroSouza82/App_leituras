-- Lançamento adiantado no uCondo (ex.: Selenita: a coleta de dezembro entra como janeiro).
--
-- Convenção em automacoes_fila (já usada pelas conferências com coalesce):
--   periodo        = mês do lançamento no uCondo (o robô abre esse mês);
--   periodo_coleta = mês das leituras, só quando difere (sempre o mês anterior).
--
-- Esta migração:
-- 1. cria a regra por condomínio (condominios.ucondo_meses_adiante: 0 ou 1);
-- 2. generaliza o campo periodo_coleta, antes restrito ao Selenita;
-- 3. faz o despacho gravar o mês do uCondo pela regra do condomínio e as conferências
--    (retomada, selo "no uCondo", limpeza de fotos, capacidade) usarem o mês da coleta;
-- 4. cria as perguntas do robô ("mês já lançado; lançar no seguinte?") e a resposta pelo app.

-- 1. Regra por condomínio ---------------------------------------------------------------
alter table public.condominios
  add column if not exists ucondo_meses_adiante smallint not null default 0
  constraint condominios_ucondo_meses_adiante_check check (ucondo_meses_adiante in (0, 1));

comment on column public.condominios.ucondo_meses_adiante is
  '1 = a coleta de um mês é lançada no uCondo no mês seguinte. 0 = mesmo mês.';

-- Mês seguinte de um YYYY-MM (nulo para formato inválido).
create or replace function public.mes_seguinte_ucondo(p_mes text)
returns text language sql immutable set search_path = '' as $fn$
  select case when p_mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    then pg_catalog.to_char((p_mes || '-01')::date + interval '1 month', 'YYYY-MM') end;
$fn$;
revoke all on function public.mes_seguinte_ucondo(text) from public, anon;
grant execute on function public.mes_seguinte_ucondo(text) to authenticated, service_role;

-- 2. periodo_coleta para qualquer condomínio, sempre o mês anterior ao lançamento --------
alter table public.automacoes_fila
  drop constraint if exists automacoes_fila_periodo_coleta_selenita_check;
alter table public.automacoes_fila
  add column if not exists periodo_coleta text;
alter table public.automacoes_fila
  add constraint automacoes_fila_periodo_coleta_check check (
    periodo_coleta is null
    or (periodo_coleta ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
        and public.mes_seguinte_ucondo(periodo_coleta) = periodo)
  );
comment on column public.automacoes_fila.periodo_coleta is
  'Mês das leituras quando o lançamento no uCondo é adiantado (periodo = mês seguinte). Nulo: coleta = periodo.';

-- 3. Funções que comparam o mês do trabalho com o mês da coleta -------------------------
-- Troca um trecho exato e falha se ele não existir (não aplica sobre versão inesperada).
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

-- Despacho do app: o pedido guarda o mês da coleta; o trabalho nasce no mês do uCondo.
select pg_temp.trocar_trecho('public.despachar_transferencias_ucondo()', array[
  [E'and periodo=pedido.periodo and servico=any(pedido.servicos) and status in (''aguardando'',''em_andamento'')) then continue; end if;',
   E'and coalesce(periodo_coleta,periodo)=pedido.periodo and servico=any(pedido.servicos) and status in (''aguardando'',''em_andamento'')) then continue; end if;'],
  [E'insert into public.automacoes_fila(user_id,condominio_id,condominio_nome,servico,periodo,total_unidades)\n          values(pedido.user_id,cond.id,cond.nome,servico_atual,pedido.periodo,quantidade) returning id into trabalho_id;',
   E'insert into public.automacoes_fila(user_id,condominio_id,condominio_nome,servico,periodo,periodo_coleta,total_unidades)\n          values(pedido.user_id,cond.id,cond.nome,servico_atual,\n            case when cond.ucondo_meses_adiante = 1 then public.mes_seguinte_ucondo(pedido.periodo) else pedido.periodo end,\n            case when cond.ucondo_meses_adiante = 1 then pedido.periodo end,\n            quantidade) returning id into trabalho_id;']
]);

-- Retomada: localiza os trabalhos do envio pelo mês da coleta.
select pg_temp.trocar_trecho('public.retomar_transferencia_ucondo(uuid)', array[[
  'where t.user_id = uid and t.condominio_id = pedido.condominio_id and t.periodo = pedido.periodo',
  'where t.user_id = uid and t.condominio_id = pedido.condominio_id and coalesce(t.periodo_coleta, t.periodo) = pedido.periodo'
]]);

-- Selo "no uCondo", limpeza de fotos na nuvem e painel de capacidade: mês da coleta.
select pg_temp.trocar_trecho('public.envios_ucondo_confirmados()', array[[
  'upper(f.servico) as servico, f.periodo as mes,',
  'upper(f.servico) as servico, coalesce(f.periodo_coleta, f.periodo) as mes,'
]]);
select pg_temp.trocar_trecho('public.fotos_nuvem_para_remover(integer,integer)', array[[
  'f.periodo = d.mes and upper(f.servico) = d.servico',
  'coalesce(f.periodo_coleta, f.periodo) = d.mes and upper(f.servico) = d.servico'
]]);
select pg_temp.trocar_trecho('public.capacidade_servidor()', array[[
  E'f.periodo = to_char(d.data_leitura at time zone ''America/Sao_Paulo'', ''YYYY-MM'')',
  E'coalesce(f.periodo_coleta, f.periodo) = to_char(d.data_leitura at time zone ''America/Sao_Paulo'', ''YYYY-MM'')'
]]);

-- 4. Perguntas do robô e resposta pelo app --------------------------------------------
create table if not exists public.ucondo_sugestoes_mes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  condominio_id uuid not null references public.condominios(id) on delete cascade,
  transferencia_id uuid not null references public.transferencias_ucondo(id) on delete cascade,
  trabalho_id uuid not null,
  periodo_lancado text not null check (periodo_lancado ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  periodo_sugerido text not null,
  status text not null default 'pendente' check (status in ('pendente', 'aceita', 'recusada')),
  respondido_por uuid references auth.users(id) on delete set null,
  respondido_em timestamptz,
  created_at timestamptz not null default now(),
  constraint ucondo_sugestoes_mes_seguinte_check
    check (periodo_sugerido = public.mes_seguinte_ucondo(periodo_lancado))
);
create unique index if not exists ucondo_sugestoes_mes_uma_pendente
  on public.ucondo_sugestoes_mes (transferencia_id) where status = 'pendente';

alter table public.ucondo_sugestoes_mes enable row level security;
revoke all on table public.ucondo_sugestoes_mes from public, anon, authenticated;
grant select on table public.ucondo_sugestoes_mes to authenticated;
grant select, insert, update on table public.ucondo_sugestoes_mes to service_role;
create policy ucondo_sugestoes_mes_select on public.ucondo_sugestoes_mes
  for select to authenticated
  using (user_id = auth.uid() or equipe_interna.equipe_pode_acessar(condominio_id));

-- Robô (service_role): registra a pergunta para o envio do trabalho.
create or replace function public.registrar_sugestao_mes_ucondo(p_trabalho_id uuid, p_periodo_sugerido text)
returns uuid language plpgsql security definer set search_path = '' as $fn$
declare
  trabalho public.automacoes_fila%rowtype;
  pedido public.transferencias_ucondo%rowtype;
  novo uuid;
begin
  select * into trabalho from public.automacoes_fila where id = p_trabalho_id;
  if not found then
    raise exception using errcode = '22023', message = 'Trabalho não encontrado.';
  end if;
  if trabalho.periodo_coleta is not null
     or p_periodo_sugerido is distinct from public.mes_seguinte_ucondo(trabalho.periodo) then
    raise exception using errcode = '22023', message = 'Sugestão de mês inválida para este trabalho.';
  end if;
  select * into pedido from public.transferencias_ucondo
    where user_id = trabalho.user_id and p_trabalho_id = any(trabalhos_ids)
    order by created_at desc limit 1;
  if not found then
    return null; -- trabalho do painel do PC: sem envio do app para perguntar
  end if;
  insert into public.ucondo_sugestoes_mes
    (user_id, condominio_id, transferencia_id, trabalho_id, periodo_lancado, periodo_sugerido)
  values (pedido.user_id, pedido.condominio_id, pedido.id, trabalho.id, trabalho.periodo, p_periodo_sugerido)
  on conflict (transferencia_id) where status = 'pendente' do nothing
  returning id into novo;
  return novo;
end;
$fn$;
revoke all on function public.registrar_sugestao_mes_ucondo(uuid, text) from public, anon, authenticated;
grant execute on function public.registrar_sugestao_mes_ucondo(uuid, text) to service_role;

-- App: responde. Aceitar passa os trabalhos ainda não concluídos do envio para o mês
-- sugerido; "sempre" (só o dono) marca o condomínio. A retomada segue pelo fluxo normal.
create or replace function public.responder_sugestao_mes_ucondo(
  p_sugestao_id uuid, p_aceitar boolean, p_sempre boolean default false)
returns text language plpgsql security definer set search_path = '' as $fn$
declare
  uid uuid := auth.uid();
  sugestao public.ucondo_sugestoes_mes%rowtype;
  pedido public.transferencias_ucondo%rowtype;
begin
  if uid is null then
    raise exception using errcode = '42501', message = 'Entre novamente na sua conta.';
  end if;
  select * into sugestao from public.ucondo_sugestoes_mes where id = p_sugestao_id for update;
  if not found or not (sugestao.user_id = uid or equipe_interna.equipe_pode_acessar(sugestao.condominio_id)) then
    raise exception using errcode = '42501', message = 'Pergunta não disponível nesta conta.';
  end if;
  if sugestao.status <> 'pendente' then
    return sugestao.status;
  end if;

  if coalesce(p_aceitar, false) then
    if coalesce(p_sempre, false) and sugestao.user_id <> uid then
      raise exception using errcode = '42501', message = 'Só o gestor do condomínio pode mudar a regra de lançamento.';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(sugestao.user_id::text, 0));
    select * into pedido from public.transferencias_ucondo where id = sugestao.transferencia_id for update;
    perform 1 from public.automacoes_fila
      where id = any(pedido.trabalhos_ids) order by id for update;
    if exists (select 1 from public.automacoes_fila
               where id = any(pedido.trabalhos_ids) and status in ('em_andamento', 'concluida')) then
      raise exception using errcode = '22023',
        message = 'Parte deste envio já foi processada. Confira no AutoFast antes de mudar o mês.';
    end if;
    update public.automacoes_fila
      set periodo_coleta = periodo, periodo = sugestao.periodo_sugerido
      where id = any(pedido.trabalhos_ids)
        and periodo = sugestao.periodo_lancado and periodo_coleta is null;
    if coalesce(p_sempre, false) then
      update public.condominios set ucondo_meses_adiante = 1 where id = sugestao.condominio_id;
    end if;
  end if;

  update public.ucondo_sugestoes_mes
    set status = case when coalesce(p_aceitar, false) then 'aceita' else 'recusada' end,
        respondido_por = uid, respondido_em = now()
    where id = sugestao.id;
  return case when coalesce(p_aceitar, false) then 'aceita' else 'recusada' end;
end;
$fn$;
revoke all on function public.responder_sugestao_mes_ucondo(uuid, boolean, boolean) from public, anon;
grant execute on function public.responder_sugestao_mes_ucondo(uuid, boolean, boolean) to authenticated;
