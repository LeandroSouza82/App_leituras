-- A aplicação pode criar pedidos, mas somente os processos privilegiados podem
-- vincular trabalhos, declarar execução ou publicar evidências de conclusão.
create policy central_transferencia_inicial on public.transferencias_ucondo
  as restrictive for insert to authenticated with check (
    status = 'aguardando' and solicitacao_id is null and coalesce(cardinality(trabalhos_ids), 0) = 0
  );
create policy central_trabalho_inicial on public.automacoes_fila
  as restrictive for insert to authenticated with check (
    status = 'aguardando' and worker_id is null and heartbeat_at is null and finalizado_em is null
    and resultado_mensagem is null and coalesce(sucessos, 0) = 0
  );
create policy central_lote_inicial on public.solicitacoes_lote
  as restrictive for insert to authenticated with check (
    status = 'pendente' and worker_id is null and heartbeat_at is null
  );
