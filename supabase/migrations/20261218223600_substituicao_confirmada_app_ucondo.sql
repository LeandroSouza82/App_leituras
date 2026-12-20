create function automacao_interna.substituicoes_app_autorizadas(p_transferencia_ids uuid[])
returns table (
  transferencia_id uuid, trabalho_id uuid, criado_em timestamptz, expira_em timestamptz,
  servico text, periodo text, quantidade_leituras integer
)
language sql stable security definer set search_path = '' as $$
  select p.id, d.trabalho_id, d.criado_em, d.expira_em, d.servico, d.periodo, d.quantidade_leituras
    from public.transferencias_ucondo p
    join public.solicitacoes_lote l on l.id = p.solicitacao_id and l.user_id = p.user_id
    join public.automacoes_fila t on t.id = any(p.trabalhos_ids) and t.user_id = p.user_id
      and t.condominio_id = p.condominio_id and l.trabalhos_ids ? t.id::text
    join public.substituicoes_decisao d on d.trabalho_id = t.id and d.user_id = p.user_id
      and d.servico = t.servico and d.periodo = t.periodo
   where p.id = any(p_transferencia_ids)
     and auth.uid() is not null
     and (p.user_id = auth.uid() or (p.solicitado_por = auth.uid()
       and equipe_interna.equipe_pode_acessar(p.condominio_id)))
     and p.status = 'despachada' and l.destino_execucao = 'aws' and l.status = 'em_andamento'
     and t.plataforma = 'ucondo' and t.status = 'em_andamento' and t.worker_id = l.worker_id
     and d.status = 'pendente' and d.expira_em > pg_catalog.statement_timestamp()
     and not d.executado_no_ucondo and d.reservado_para_clique is null and d.consumido_em is null
     and d.elegivel_aceite_automatico is false
     and d.dados_validacao @> '{"confirmacao_no_app":true}'::jsonb
$$;
revoke all on function automacao_interna.substituicoes_app_autorizadas(uuid[]) from public, anon, authenticated;

create function public.substituicoes_pendentes_app_ucondo(p_transferencia_ids uuid[])
returns table (
  transferencia_id uuid, trabalho_id uuid, criado_em timestamptz, expira_em timestamptz,
  servico text, periodo text, quantidade_leituras integer
)
language sql stable security definer set search_path = '' as $$
  select * from automacao_interna.substituicoes_app_autorizadas(p_transferencia_ids)
$$;

create function public.responder_substituicao_app_ucondo(
  p_transferencia_id uuid, p_trabalho_id uuid, p_criado_em timestamptz, p_aceitar boolean
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_aceitar is null or auth.uid() is null then
    raise exception using errcode='42501', message='Entre na sua conta para responder à autorização.';
  end if;

  update public.substituicoes_decisao d
     set status = case when p_aceitar then 'aprovado' else 'recusado' end,
         decidido_por = 'user:' || auth.uid()::text,
         decidido_em = pg_catalog.clock_timestamp(),
         motivo_decisao = case when p_aceitar then 'Substituição autorizada no aplicativo.'
           else 'Substituição recusada no aplicativo.' end,
         updated_at = pg_catalog.clock_timestamp()
   where d.trabalho_id = p_trabalho_id and d.criado_em = p_criado_em
     and d.status = 'pendente' and d.expira_em > pg_catalog.clock_timestamp()
     and not d.executado_no_ucondo and d.reservado_para_clique is null and d.consumido_em is null
     and exists (
       select 1 from automacao_interna.substituicoes_app_autorizadas(array[p_transferencia_id]) p
        where p.trabalho_id = d.trabalho_id and p.criado_em = d.criado_em
     );

  if not found then
    raise exception using errcode='22023', message='A autorização venceu, já recebeu resposta ou não está disponível nesta conta.';
  end if;
end;
$$;

revoke all on function public.substituicoes_pendentes_app_ucondo(uuid[]) from public, anon;
revoke all on function public.responder_substituicao_app_ucondo(uuid,uuid,timestamptz,boolean) from public, anon;
grant execute on function public.substituicoes_pendentes_app_ucondo(uuid[]) to authenticated;
grant execute on function public.responder_substituicao_app_ucondo(uuid,uuid,timestamptz,boolean) to authenticated;
