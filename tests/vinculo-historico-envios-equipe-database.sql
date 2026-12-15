-- Rodar somente em homologação com a estrutura-base e as migrations da central.
begin;

insert into auth.users (id) values
  ('00000000-0000-4000-9000-000000000001'),
  ('00000000-0000-4000-9000-000000000002'),
  ('00000000-0000-4000-9000-000000000003');
insert into equipe_interna.administradores(user_id) values ('00000000-0000-4000-9000-000000000001');
insert into public.condominios (id, user_id, nome, tipo_leitura, apartamentos, dia_leitura, valor) values
  ('00000000-0000-4000-9000-000000000010','00000000-0000-4000-9000-000000000001','AmostraAgua teste gestor','Água e Gás', 1, 10, 0),
  ('00000000-0000-4000-9000-000000000011','00000000-0000-4000-9000-000000000002','AmostraAgua teste origem','Somente Água', 1, 10, 0),
  ('00000000-0000-4000-9000-000000000012','00000000-0000-4000-9000-000000000002','Cadastro pessoal','Somente Água', 1, 10, 0);
insert into public.unidades(condominio_id,nome) values
  ('00000000-0000-4000-9000-000000000010','AP-101'),
  ('00000000-0000-4000-9000-000000000011','AP-101'),
  ('00000000-0000-4000-9000-000000000012','AP-201');
insert into equipe_interna.convites (id, administrador_id, aceito_por, aceito_em, expira_em, token_hash, revogado_em)
values ('00000000-0000-4000-9000-000000000020','00000000-0000-4000-9000-000000000001','00000000-0000-4000-9000-000000000002',
  now()-interval '2 days',now()+interval '1 day','vinculo-historico-fixture',now()-interval '1 day');

insert into public.automacoes_fila (id,user_id,condominio_id,condominio_nome,plataforma,servico,periodo,status,total_unidades,
  sucessos,pendencias,erros,finalizado_em,worker_id,resultado_mensagem)
values
('00000000-0000-4000-9000-000000000040','00000000-0000-4000-9000-000000000002','00000000-0000-4000-9000-000000000011',
 'AmostraAgua teste origem','ucondo','AGUA','2026-12','concluida',1,1,0,0,now(),'aws-autofast-fixture',
 'Fluxo completo concluído (AGUA): 1 unidades com leituras conferidas (1 fotos confirmadas, 0 marcadas sem foto).'),
('00000000-0000-4000-9000-000000000041','00000000-0000-4000-9000-000000000002','00000000-0000-4000-9000-000000000012',
 'Cadastro pessoal','ucondo','AGUA','2026-12','concluida',1,1,0,0,now(),'aws-autofast-fixture',
 'Fluxo completo concluído (AGUA): 1 unidades com leituras conferidas (1 fotos confirmadas, 0 marcadas sem foto).');
insert into public.solicitacoes_lote (id,user_id,destino_execucao,status,total_trabalhos,trabalhos_ids)
values
('00000000-0000-4000-9000-000000000030','00000000-0000-4000-9000-000000000002','aws','concluido',1,
  '["00000000-0000-4000-9000-000000000040"]'),
('00000000-0000-4000-9000-000000000031','00000000-0000-4000-9000-000000000002','aws','concluido',1,
  '["00000000-0000-4000-9000-000000000041"]');
insert into public.transferencias_ucondo (id,user_id,condominio_id,condominio_nome,periodo,status,trabalhos_ids,solicitacao_id,servicos,manifesto,assinatura,created_at)
values
('00000000-0000-4000-9000-000000000050','00000000-0000-4000-9000-000000000002','00000000-0000-4000-9000-000000000011',
 'AmostraAgua teste origem','2026-12','despachada',array['00000000-0000-4000-9000-000000000040']::uuid[],
 '00000000-0000-4000-9000-000000000030',array['AGUA'],
 '[{"id":"00000000-0000-4000-9000-000000000060","unidade":"AP-101","servico":"AGUA","leitura_atual":10,"foto_url":"https://fixture.supabase.co/storage/v1/object/public/fotos_leituras/equipe/autorizada.jpg"}]',
 'vinculo-historico-amostraAgua', now()-interval '1 minute'),
('00000000-0000-4000-9000-000000000051','00000000-0000-4000-9000-000000000002','00000000-0000-4000-9000-000000000012',
 'Cadastro pessoal','2026-12','despachada',array['00000000-0000-4000-9000-000000000041']::uuid[],
 '00000000-0000-4000-9000-000000000031',array['AGUA'],
 '[{"id":"00000000-0000-4000-9000-000000000061","unidade":"AP-201","servico":"AGUA","leitura_atual":10,"foto_url":"pessoal-fixture"}]',
 'vinculo-historico-pessoal', now()-interval '1 minute');

insert into public.leituras_detalhes
  (id,condominio_id,unidade_id,servico,leitura_atual,foto_url,data_leitura,leiturista_id,condominio_nome)
values ('00000000-0000-4000-9000-000000000060','00000000-0000-4000-9000-000000000011','AP-101','AGUA',12,
  'https://fixture.supabase.co/storage/v1/object/public/fotos_leituras/equipe/autorizada.jpg',
  '2026-12-10T15:00:00Z','00000000-0000-4000-9000-000000000002','AmostraAgua teste origem');
insert into storage.objects (id,bucket_id,name,owner_id)
values
  ('00000000-0000-4000-9000-000000000070','fotos_leituras','equipe/autorizada.jpg','00000000-0000-4000-9000-000000000002'),
  ('00000000-0000-4000-9000-000000000071','fotos_leituras','equipe/pessoal.jpg','00000000-0000-4000-9000-000000000002');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-9000-000000000001', true);
set local role authenticated;
do $$ begin
  if exists (select 1 from public.transferencias_ucondo where id='00000000-0000-4000-9000-000000000050') then
    raise exception 'O convite revogado não deve revelar o envio sem vínculo histórico.';
  end if;
  begin
    perform equipe_interna.registrar_envio_ucondo_historico('00000000-0000-4000-9000-000000000050','00000000-0000-4000-9000-000000000010');
    raise exception 'O usuário autenticado não pode registrar a associação.';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select equipe_interna.registrar_envio_ucondo_historico('00000000-0000-4000-9000-000000000050','00000000-0000-4000-9000-000000000010');
select equipe_interna.registrar_envio_ucondo_historico('00000000-0000-4000-9000-000000000050','00000000-0000-4000-9000-000000000010');
do $$ begin
  begin
    perform equipe_interna.registrar_envio_ucondo_historico('00000000-0000-4000-9000-000000000051','00000000-0000-4000-9000-000000000010');
    raise exception 'Unidades divergentes não podem ser associadas.';
  exception when invalid_parameter_value then null;
  end;
end $$;

select equipe_interna.indexar_leituras_envio_historico('00000000-0000-4000-9000-000000000050');
select equipe_interna.indexar_leituras_envio_historico('00000000-0000-4000-9000-000000000050');

set local role authenticated;
do $$ begin
  if not exists (select 1 from public.equipe_leituras_ucondo_historicas('00000000-0000-4000-9000-000000000010',
    '00000000-0000-4000-9000-000000000002','2026-12')
    where leitura_atual=10 and unidade_id='AP-101' and foto_url like '%/autorizada.jpg') then
    raise exception 'A consulta histórica deve usar o valor do envio e autorizar sua foto vinculada.';
  end if;
  if exists (select 1 from public.equipe_leituras_ucondo_historicas('00000000-0000-4000-9000-000000000010',
    '00000000-0000-4000-9000-000000000002','2026-11')) then
    raise exception 'A consulta histórica não pode cruzar competências.';
  end if;
  if (select count(*) from storage.objects where bucket_id='fotos_leituras' and name in ('equipe/autorizada.jpg','equipe/pessoal.jpg')) <> 1
    or not exists (select 1 from storage.objects where bucket_id='fotos_leituras' and name='equipe/autorizada.jpg') then
    raise exception 'O gestor só pode ver a foto vinculada ao envio.';
  end if;
  if (select count(*) from public.transferencias_ucondo where id in (
      '00000000-0000-4000-9000-000000000050','00000000-0000-4000-9000-000000000051')) <> 1
    or (select count(*) from public.automacoes_fila where id in (
      '00000000-0000-4000-9000-000000000040','00000000-0000-4000-9000-000000000041')) <> 1
    or (select count(*) from public.solicitacoes_lote where id in (
      '00000000-0000-4000-9000-000000000030','00000000-0000-4000-9000-000000000031')) <> 1 then
    raise exception 'O gestor deve ler apenas a transferência, o trabalho e o lote vinculados.';
  end if;
  if not exists (select 1 from public.transferencias_ucondo where id='00000000-0000-4000-9000-000000000050'
    and user_id='00000000-0000-4000-9000-000000000002' and condominio_id='00000000-0000-4000-9000-000000000011') then
    raise exception 'O histórico deve preservar o vínculo original da transferência.';
  end if;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-9000-000000000003', true);
do $$ begin
  if exists (select 1 from public.transferencias_ucondo where id='00000000-0000-4000-9000-000000000050')
    or exists (select 1 from public.automacoes_fila where id='00000000-0000-4000-9000-000000000040')
    or exists (select 1 from public.solicitacoes_lote where id='00000000-0000-4000-9000-000000000030')
    or exists (select 1 from public.equipe_leituras_ucondo_historicas('00000000-0000-4000-9000-000000000010',
      '00000000-0000-4000-9000-000000000002','2026-12'))
    or exists (select 1 from storage.objects where bucket_id='fotos_leituras' and name='equipe/autorizada.jpg') then
    raise exception 'Uma terceira conta não pode ver o histórico autorizado.';
  end if;
end $$;
reset role;
rollback;
