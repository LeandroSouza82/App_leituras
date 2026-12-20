-- Execute somente em um banco de teste com as migrations e a estrutura-base
-- (psql -v ON_ERROR_STOP=1 -f tests/unidade-pendencias-database.sql). Tudo é desfeito no fim.
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'),('22222222-2222-2222-2222-222222222222');
insert into public.automacoes_fila (id, user_id) values ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111');
insert into public.unidade_pendencias(id,user_id,trabalho_id,servico,periodo,unidade_nome,codigo,foto_comprimida_path)
values ('bbbbbbbb-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001','AGUA','2026-12','APTO-101','LEITURA_EXISTENTE_DIVERGENTE','pend/1.jpg');
select 'clique_explicito', clique_executado = false from public.unidade_pendencias;
select 'foto_7dias', foto_expira_em between now()+interval '6 days 23 hours' and now()+interval '7 days 1 minute' from public.unidade_pendencias;
-- pendência duplicada viva é recusada
do $$ begin
  insert into public.unidade_pendencias(user_id,trabalho_id,servico,periodo,unidade_nome,codigo)
  values ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001','AGUA','2026-12','APTO-101','LEITURA_EXISTENTE_DIVERGENTE');
  raise exception 'DUPLICOU';
exception when unique_violation then raise notice 'duplicata_recusada OK'; end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222',false);
select 'outro_usuario_ve', count(*) from public.unidade_pendencias;
do $$ begin perform public.registrar_decisao_unidade('bbbbbbbb-0000-0000-0000-000000000001','manter');
  raise exception 'OUTRO_DECIDIU'; exception when insufficient_privilege then raise notice 'outro_usuario_bloqueado OK'; end $$;
do $$ begin update public.unidade_pendencias set status='cancelada'; raise exception 'UPDATE_DIRETO';
  exception when insufficient_privilege then raise notice 'update_direto_bloqueado OK'; end $$;
select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
select 'dono_ve', count(*) from public.unidade_pendencias;
do $$ begin perform public.registrar_decisao_unidade('bbbbbbbb-0000-0000-0000-000000000001','substituir');
  raise exception 'TROCA_LEITURA_ACEITA'; exception when invalid_parameter_value then raise notice 'troca_de_leitura_ainda_nao OK'; end $$;
do $$ begin perform public.registrar_decisao_unidade('bbbbbbbb-0000-0000-0000-000000000001','reautenticar');
  raise exception 'ACAO_INVALIDA_ACEITA'; exception when invalid_parameter_value then raise notice 'acao_invalida_recusada OK'; end $$;
select 'clique1', public.registrar_decisao_unidade('bbbbbbbb-0000-0000-0000-000000000001','manter','k1');
select 'clique2', public.registrar_decisao_unidade('bbbbbbbb-0000-0000-0000-000000000001','manter','k2');
do $$ begin perform public.registrar_decisao_unidade('bbbbbbbb-0000-0000-0000-000000000001','pular');
  raise exception 'TROCOU'; exception when serialization_failure then raise notice 'decisao_diferente_recusada OK'; end $$;
do $$ begin perform public.consumir_decisao_unidade('bbbbbbbb-0000-0000-0000-000000000001','w');
  raise exception 'APP_CONSUMIU'; exception when insufficient_privilege then raise notice 'app_nao_consome OK'; end $$;
reset role;
set role service_role;
select 'consumo1', public.consumir_decisao_unidade('bbbbbbbb-0000-0000-0000-000000000001','worker-aws');
select 'consumo2', public.consumir_decisao_unidade('bbbbbbbb-0000-0000-0000-000000000001','worker-aws');
select 'vencidas_hoje', count(*) from public.pendencias_fotos_vencidas();
update public.unidade_pendencias set foto_expira_em = now() - interval '1 second';
select 'fotos_vencidas', count(*) from public.pendencias_fotos_vencidas();
select 'foto_saiu', foto_comprimida_path is null and foto_expira_em is null from public.unidade_pendencias;
reset role;
rollback;
