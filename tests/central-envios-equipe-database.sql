-- Execute somente em um banco de teste com as migrations e a estrutura-base.
begin;

-- UUIDs sintéticos, contagens do AmostraAgua (154/128) e competência de lançamento adiantada.
insert into auth.users (id) values ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002'), ('00000000-0000-4000-8000-000000000003');
insert into public.condominios (id, user_id, nome, tipo_leitura, apartamentos, dia_leitura, valor)
values ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001','AmostraAgua fixture','Somente Água',154, 10, 0);
insert into equipe_interna.administradores(user_id) values ('00000000-0000-4000-8000-000000000001');
insert into equipe_interna.convites (id, administrador_id, aceito_por, aceito_em, expira_em, token_hash)
values ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002', now(), now() + interval '1 day', 'central-envios-fixture-token');
insert into equipe_interna.condominios_convidados (condominio_id, convite_id)
values ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select public.equipe_definir_conclusao_ucondo('00000000-0000-4000-8000-000000000010','2026-12',true);
do $$ begin
  if not exists (select 1 from public.equipe_conclusoes_ucondo('2026-12') where solicitada and not concluido) then
    raise exception '11. Marcação com coleta ausente deve permanecer pendente';
  end if;
end $$;
reset role;

insert into public.unidades (condominio_id,nome)
select '00000000-0000-4000-8000-000000000010', 'AP-' || g from generate_series(1,154) g;
insert into public.leituras_detalhes (id,condominio_id,unidade_id,servico,leitura_atual,foto_url,data_leitura,leiturista_id,condominio_nome)
select gen_random_uuid(),'00000000-0000-4000-8000-000000000010','AP-' || g,'AGUA',g,'foto-' || g,
  '2026-12-10T15:00Z','00000000-0000-4000-8000-000000000002','AmostraAgua fixture' from generate_series(1,154) g;
insert into public.automacoes_fila (id,user_id,condominio_id,condominio_nome,plataforma,servico,periodo,periodo_coleta,status,total_unidades,
  sucessos,pendencias,erros,heartbeat_at,worker_id,resultado_mensagem)
values ('00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000010',
  'AmostraAgua fixture','ucondo','AGUA','2027-01','2026-12','em_andamento',154,128,0,0,now(),'aws-autofast-fixture',
  'Leituras conferidas: 154/154 unidades. Fotos confirmadas: 128/154 unidades.');
insert into public.solicitacoes_lote (id,user_id,destino_execucao,status,total_trabalhos,trabalhos_ids,heartbeat_at,worker_id)
values ('00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000001','aws','em_andamento',1,
  '["00000000-0000-4000-8000-000000000040"]',now(),'aws-autofast-fixture');
insert into public.transferencias_ucondo (id,user_id,condominio_id,condominio_nome,periodo,status,trabalhos_ids,solicitacao_id,servicos,manifesto,created_at,assinatura)
select '00000000-0000-4000-8000-000000000050','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000010',
  'AmostraAgua fixture','2026-12','despachada',array['00000000-0000-4000-8000-000000000040']::uuid[],
  '00000000-0000-4000-8000-000000000030',array['AGUA'],
  jsonb_agg(jsonb_build_object('id',id,'unidade',unidade_id,'servico',servico,'leitura_atual',leitura_atual,'foto_url',foto_url)),
  now() - interval '1 minute','central-envios-fixture-amostraAgua'
from public.leituras_detalhes where condominio_id='00000000-0000-4000-8000-000000000010';

set local role authenticated;
do $$ begin
  if not exists (select 1 from public.equipe_conclusoes_ucondo('2026-12') where solicitada and not concluido) then
    raise exception '14. Com 128 de 154 fotos, a conclusão deve ficar pendente';
  end if;
  if not (public.central_envios_ucondo()->'ativos' ? '00000000-0000-4000-8000-000000000050'
    and public.central_envios_ucondo()#>>'{servidor,estado}'='ocupado') then
    raise exception '24. O leiturista autorizado perdeu o trabalho ativo da equipe';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000003', true);
do $$ begin
  if public.central_envios_ucondo()->'ativos' <> '[]'::jsonb
    or public.central_envios_ucondo()#>>'{servidor,ocupado_sem_detalhes}' <> 'true' then
    raise exception '27. A conta externa deve ver somente o estado ocupado';
  end if;
  if exists (select 1 from public.equipe_conclusoes_ucondo('2026-12')) then
    raise exception '08. A conta externa acessou a equipe';
  end if;
  begin
    perform public.equipe_definir_conclusao_ucondo('00000000-0000-4000-8000-000000000010','2026-12',true);
    raise exception '08. A conta externa alterou a conclusão';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

update public.automacoes_fila set status='concluida', sucessos=154, finalizado_em=now(),
  resultado_mensagem='Fluxo completo concluído (AGUA): 154 unidades com leituras conferidas (154 fotos confirmadas, 0 marcadas sem foto).'
where id='00000000-0000-4000-8000-000000000040';
update public.solicitacoes_lote set status='concluido' where id='00000000-0000-4000-8000-000000000030';

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
set local role authenticated;
do $$ begin
  if not exists (select 1 from public.equipe_conclusoes_ucondo('2026-12') where concluido
    and concluido_por='00000000-0000-4000-8000-000000000002') then
    raise exception '17/20. A confirmação deve concluir a coleta de dezembro com a autoria da marcação';
  end if;
  if exists (select 1 from public.equipe_conclusoes_ucondo('2027-01') where concluido) then
    raise exception '20. A competência de lançamento foi confundida com a coleta';
  end if;
end $$;
select public.equipe_definir_conclusao_ucondo('00000000-0000-4000-8000-000000000010','2026-12',false);
do $$ begin
  if exists (select 1 from public.equipe_conclusoes_ucondo('2026-12') where concluido or solicitada) then
    raise exception '16. Um envio comprovado não deve concluir o condomínio sem marcação';
  end if;
end $$;
select public.equipe_permitir_cadastro('00000000-0000-4000-8000-000000000020',true);
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
select public.equipe_cadastrar_condominio('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000020',
  '{"nome":"Fixture importado","tipo_leitura":"Somente Gás","apartamentos":1,"valor":19.50,"dia_leitura":"10","servico_planilha":"GAS",
    "unidades":[{"unidade":"7-305","leituraAnterior":510.5180}]}');
select public.equipe_cadastrar_condominio('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000020',
  '{"nome":"Fixture importado","tipo_leitura":"Somente Gás","apartamentos":1,"valor":19.50,"dia_leitura":"10"}');
reset role;
do $$ begin
  if not exists (select 1 from public.condominios where id='00000000-0000-4000-8000-000000000011'
    and user_id='00000000-0000-4000-8000-000000000001' and valor=0)
    or not exists (select 1 from equipe_interna.valores_leiturista where condominio_id='00000000-0000-4000-8000-000000000011'
      and leiturista_id='00000000-0000-4000-8000-000000000002' and valor=19.50)
    or not exists (select 1 from public.unidades_leituras where condominio_nome='00000000-0000-4000-8000-000000000011'
      and servico='GAS' and unidade='7-305' and abs(leitura_anterior-510.5180)<0.00001) then
    raise exception '10. Cadastro importado deve ser do gestor, preservar valor individual e guardar a leitura anterior';
  end if;
end $$;
update equipe_interna.convites set revogado_em=now() where id='00000000-0000-4000-8000-000000000020';
set local role authenticated;
do $$ begin
  if exists (select 1 from public.equipe_conclusoes_ucondo('2026-12')) then raise exception '07. Acesso revogado'; end if;
  begin
    perform public.equipe_cadastrar_condominio('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000020',
      '{"nome":"Bloqueado","tipo_leitura":"Somente Gás","apartamentos":1,"valor":0,"dia_leitura":"10"}');
    raise exception '10. Convite revogado aceitou cadastro';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.leituras_detalhes where condominio_id='00000000-0000-4000-8000-000000000010') <> 154 then
    raise exception '07. Saída do membro removeu coletas';
  end if;
end $$;

-- O envio corrigido confirma seu próprio manifesto. A atividade anterior permanece atribuída ao original.
insert into public.automacoes_fila (id,user_id,condominio_id,condominio_nome,plataforma,servico,periodo,status,total_unidades,
  sucessos,pendencias,erros,heartbeat_at,finalizado_em,worker_id,resultado_mensagem)
values
  ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',
    'AmostraGas fixture','ucondo','GAS','2026-12','erro',24,0,0,1,now(),now(),'aws-autofast-fixture',
    'Existe uma importação anterior sem confirmação.'),
  ('00000000-0000-4000-8000-000000000042','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',
    'AmostraGas fixture','ucondo','GAS','2026-12','concluida',24,24,0,0,now(),now(),'aws-autofast-fixture',
    'Fluxo completo concluído (GAS): 24 unidades com leituras conferidas (24 fotos confirmadas, 0 marcadas sem foto).');
insert into public.transferencias_ucondo
  (id,user_id,condominio_id,condominio_nome,periodo,status,trabalhos_ids,servicos,manifesto,created_at,assinatura)
select case when versao=1 then '00000000-0000-4000-8000-000000000051'::uuid else '00000000-0000-4000-8000-000000000052'::uuid end,
  '00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',
  'AmostraGas fixture','2026-12','despachada',
  array[case when versao=1 then '00000000-0000-4000-8000-000000000041'::uuid else '00000000-0000-4000-8000-000000000042'::uuid end],
  array['GAS'],
  (select jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'servico','GAS','unidade',
    case when g=21 then '7-305' else 'UN-' || g end,
    'leitura_atual',case when g=21 and versao=1 then 510.7100 when g=21 then 510.5180 else 600 end,
    'foto_url','foto-' || g)) from generate_series(1,24) g),
  now() - make_interval(mins => 3-versao), 'central-amostra-gas-' || versao
from generate_series(1,2) versao;
insert into public.automacoes_atividade (trabalho_id,user_id,instante,nivel,mensagem)
values ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000001',
  now() - interval '2 minutes','erro','Relatório uCondo: Linha 21: Consumo apurado é inválido (-0.0080).'),
  ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000001',
  now() - interval '1 minute','erro','Existe uma importação anterior sem confirmação.');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
set local role authenticated;
do $$
declare d jsonb;
begin
  select x into strict d from public.central_diagnosticos_ucondo(array['00000000-0000-4000-8000-000000000051']::uuid[]) x;
  if d->>'resolvida_por' is distinct from '00000000-0000-4000-8000-000000000052'
    or d->>'unidade_corrigida' is distinct from '7-305'
    or d#>>'{eventos,0,mensagem}' not like '%Consumo apurado%' or jsonb_array_length(d->'eventos') <> 2 then
    raise exception '33/50/51. A causa original e a transferência corrigida devem ficar disponíveis no histórico';
  end if;
end $$;
reset role;

rollback;
