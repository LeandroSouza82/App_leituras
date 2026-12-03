-- O convidado acompanha o andamento do robô nos envios dos condomínios compartilhados
-- com ele (somente leitura). Os envios ficam registrados na conta gestora.
create policy equipe_automacoes_fila_select on public.automacoes_fila for select to authenticated
  using (condominio_id is not null and equipe_interna.equipe_pode_acessar(condominio_id));
create policy equipe_solicitacoes_lote_select on public.solicitacoes_lote for select to authenticated
  using (exists (select 1 from public.transferencias_ucondo t
    where t.solicitacao_id = solicitacoes_lote.id and equipe_interna.equipe_pode_acessar(t.condominio_id)));
