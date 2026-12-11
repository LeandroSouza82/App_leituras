-- Consultas da central. As origens da fila e do progresso continuam no executor.
create or replace function automacao_interna.manifesto_confirmado_ucondo(
  p public.transferencias_ucondo, t public.automacoes_fila
) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(
    p.status = 'despachada' and t.id = any(p.trabalhos_ids)
    and t.user_id = p.user_id and t.condominio_id = p.condominio_id
    and t.plataforma = 'ucondo' and coalesce(t.periodo_coleta, t.periodo) = p.periodo
    and t.servico = any(p.servicos)
    and automacao_interna.confirmacao_final_ucondo(t)
    and a.total = t.total_unidades and a.unicas = a.total and a.validas = a.total
    and a.dispensas = (regexp_match(t.resultado_mensagem, '([0-9]{1,6}) marcadas sem foto'))[1]::int
    and automacao_interna.unidades_fora_grade_ucondo(t) <@ a.unidades_dispensadas
    and t.finalizado_em >= p.created_at, false)
  from (
    select count(*) total, count(distinct m->>'unidade') unicas,
      count(*) filter (where nullif(btrim(m->>'unidade'), '') is not null
        and nullif(m->>'id', '') is not null and jsonb_typeof(m->'leitura_atual') = 'number'
        and (dispensa or (m->>'sem_medidor' is distinct from 'true' and nullif(m->>'foto_url', '') is not null))) validas,
      count(*) filter (where dispensa) dispensas,
      coalesce(array_agg(m->>'unidade') filter (where dispensa), '{}'::text[]) unidades_dispensadas
    from jsonb_array_elements(p.manifesto) m
    cross join lateral (select coalesce(m->>'sem_medidor' = 'true' and m->'leitura_atual' = '0'::jsonb
      and exists (select 1 from public.unidades u where u.condominio_id = p.condominio_id
        and u.nome = m->>'unidade' and t.servico = any(u.servicos_sem_medidor)), false) as dispensa) d
    where m->>'servico' = t.servico
  ) a;
$$;

revoke all on function automacao_interna.manifesto_confirmado_ucondo(public.transferencias_ucondo, public.automacoes_fila)
  from public, anon, authenticated;

create or replace function equipe_interna.central_envios_ucondo()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with ativos as (
    select p.id
    from public.transferencias_ucondo p
    where (p.user_id = (select auth.uid()) or equipe_interna.equipe_pode_acessar(p.condominio_id))
      and (p.status = 'aguardando' or (p.status = 'despachada' and (
        exists (select 1 from public.automacoes_fila f where f.id = any(p.trabalhos_ids)
          and f.user_id = p.user_id and f.status in ('aguardando', 'em_andamento'))
        or exists (select 1 from public.solicitacoes_lote l where l.id = p.solicitacao_id
          and l.user_id = p.user_id and l.status in ('pendente', 'em_andamento'))
      )))
  ), aws as (
    select l.user_id, l.id, l.trabalhos_ids,
      greatest(l.heartbeat_at, (select max(f.heartbeat_at) from public.automacoes_fila f
        where f.id::text in (select jsonb_array_elements_text(l.trabalhos_ids))
          and f.user_id = l.user_id and f.status = 'em_andamento')) as sinal
    from public.solicitacoes_lote l
    where l.destino_execucao = 'aws' and l.status = 'em_andamento'
  ), presenca as (
    select bool_or(ativo) as online
    from public.workers_presenca
    where worker_id like 'aws-autofast-%' and heartbeat_at >= now() - interval '90 seconds'
  ), servidor as (
    select case
      when exists (select 1 from aws where sinal >= now() - interval '90 seconds') then 'ocupado'
      when exists (select 1 from aws) then 'sem_atualizacao'
      when presenca.online then 'disponivel'
      when presenca.online = false then 'offline'
      else 'desconhecido' end as estado,
      exists (select 1 from aws a where a.sinal >= now() - interval '90 seconds'
        and not exists (
          select 1 from public.transferencias_ucondo p
          where p.solicitacao_id = a.id and p.user_id = a.user_id
            and (p.user_id = (select auth.uid()) or equipe_interna.equipe_pode_acessar(p.condominio_id))
        )) as ocupado_sem_detalhes
    from presenca
  )
  select case when (select auth.uid()) is not null then jsonb_build_object(
    'ativos', coalesce((select jsonb_agg(id) from ativos), '[]'::jsonb),
    'servidor', to_jsonb(servidor)
  ) end from servidor;
$$;

create or replace function public.central_envios_ucondo()
returns jsonb language sql stable set search_path = ''
as $$ select equipe_interna.central_envios_ucondo(); $$;

create or replace function equipe_interna.central_diagnosticos_ucondo(p_ids uuid[])
returns setof jsonb
language sql stable security definer set search_path = ''
as $$
  with pedidos_autorizados as (
    select p.*
    from public.transferencias_ucondo p
    where p.id = any(p_ids) and cardinality(p_ids) <= 100
      and (p.user_id = (select auth.uid()) or equipe_interna.equipe_pode_acessar(p.condominio_id))
  )
  select jsonb_build_object('transferencia_id', p.id, 'eventos', logs.eventos, 'resolvida_por', correcao.id,
    'unidade_corrigida', correcao.unidade_corrigida, 'autores_coleta', autoria.autores, 'concluido_por', (
      select l.concluido_por from public.leituras l
      where l.condominio_id = p.condominio_id and l.user_id = p.user_id
        and l.mes_referencia = p.periodo and l.concluido
    ))
  from pedidos_autorizados p
  cross join lateral (
    select coalesce(jsonb_agg(distinct d.leiturista_id), '[]'::jsonb) autores
    from jsonb_array_elements(p.manifesto) m
    join public.leituras_detalhes d on d.id = case when (m->>'id') ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
      then (m->>'id')::uuid end and d.condominio_id = p.condominio_id and d.servico = m->>'servico'
      and d.unidade_id = m->>'unidade' and d.leiturista_id is not null
      and to_char(d.data_leitura at time zone 'America/Sao_Paulo', 'YYYY-MM') = p.periodo
  ) autoria
  cross join lateral (
    select coalesce(jsonb_agg(to_jsonb(e) order by e.instante, e.id), '[]'::jsonb) as eventos
    from (
      select a.id, a.instante, a.trabalho_id, t.servico,
        regexp_replace(
          split_part(regexp_replace(a.mensagem, '(https?://|file://|s3://)[^[:space:]]+', '[endereço omitido]', 'gi'),
            '. Diagnóstico local:', 1),
          '(authorization|cookie|token|senha|password|service_role|api[_ -]?key|bearer)[[:space:]:=]+.*$',
          '[detalhes protegidos]', 'i'
        ) as mensagem
      from public.automacoes_atividade a
      join public.automacoes_fila t on t.id = a.trabalho_id and t.user_id = a.user_id
      where t.id = any(p.trabalhos_ids) and t.user_id = p.user_id
        and t.condominio_id = p.condominio_id and a.nivel = 'erro'
        and (select auth.uid()) is not null
      order by a.instante, a.id
      limit 30
    ) e
  ) logs
  left join lateral (
    select q.id, (
      select case when count(*) = 1 then max(antiga->>'unidade') end
      from jsonb_array_elements(p.manifesto) antiga
      join jsonb_array_elements(q.manifesto) nova
        on nova->>'unidade' = antiga->>'unidade' and nova->>'servico' = antiga->>'servico'
      where nova->'leitura_atual' is distinct from antiga->'leitura_atual'
    ) as unidade_corrigida
    from public.transferencias_ucondo q
    where q.user_id = p.user_id and q.condominio_id = p.condominio_id and q.periodo = p.periodo
      and q.created_at > p.created_at and q.status = 'despachada' and p.servicos <@ q.servicos
      and p.total_leituras > 0 and jsonb_array_length(p.manifesto) = p.total_leituras
      and (p.status = 'erro' or exists (select 1 from public.automacoes_fila f
        where f.id = any(p.trabalhos_ids) and f.user_id = p.user_id
          and f.status in ('erro', 'cancelada', 'concluida_com_pendencias')))
      and not exists (select 1 from public.automacoes_fila f
        where f.id = any(p.trabalhos_ids) and f.user_id = p.user_id and f.status in ('aguardando', 'em_andamento'))
      and not exists (
        select 1 from unnest(p.servicos) s(servico)
        where not exists (select 1 from public.automacoes_fila t
          where t.id = any(q.trabalhos_ids) and t.servico = s.servico
            and automacao_interna.manifesto_confirmado_ucondo(q, t))
      )
      and not exists (
        select m->>'servico', m->>'unidade' from jsonb_array_elements(p.manifesto) m
        except
        select m->>'servico', m->>'unidade' from jsonb_array_elements(q.manifesto) m
      )
    order by q.created_at, q.id
    limit 1
  ) correcao on true;
$$;

create or replace function public.central_diagnosticos_ucondo(p_ids uuid[])
returns setof jsonb language sql stable set search_path = ''
as $$ select * from equipe_interna.central_diagnosticos_ucondo(p_ids); $$;

revoke all on function equipe_interna.central_envios_ucondo(), public.central_envios_ucondo(),
  equipe_interna.central_diagnosticos_ucondo(uuid[]), public.central_diagnosticos_ucondo(uuid[]) from public, anon;
grant execute on function equipe_interna.central_envios_ucondo(), public.central_envios_ucondo(),
  equipe_interna.central_diagnosticos_ucondo(uuid[]), public.central_diagnosticos_ucondo(uuid[]) to authenticated;
