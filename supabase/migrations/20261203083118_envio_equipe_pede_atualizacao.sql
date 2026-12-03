-- Versões do app anteriores à 1.2.20 chamam solicitar_transferencia_ucondo também
-- para os condomínios compartilhados pela equipe, e recebiam "Condomínio não
-- disponível nesta conta.". Agora o servidor explica que é preciso atualizar.
-- O código 42501 é mantido: a 1.2.18/1.2.19 mostram a mensagem no envio e a
-- 1.2.20 usa esse código para tentar de novo pela rota da equipe.
create or replace function public.solicitar_transferencia_ucondo(p_condominio_id uuid, p_periodo text, p_servicos text[], p_leituras_ids uuid[])
 returns public.transferencias_ucondo
 language plpgsql
 set search_path to ''
as $function$
declare
  uid uuid := auth.uid();
  dados jsonb;
  assinatura_calculada text;
  resposta public.transferencias_ucondo%rowtype;
  servicos_ordenados text[];
  ids uuid[];
begin
  if uid is null then raise exception using errcode='42501',message='Entre novamente na sua conta.'; end if;
  if not exists(select 1 from public.condominios c where c.id=p_condominio_id and c.user_id=uid)
     and equipe_interna.equipe_pode_acessar(p_condominio_id) then
    raise exception using errcode='42501',
      message='Este condomínio é da sua equipe. Atualize o Fast Leituras para a versão 1.2.20 ou mais nova para enviar ao uCondo. Suas leituras e fotos estão salvas.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,0));
  select array_agg(s order by s) into servicos_ordenados from unnest(p_servicos) s;
  dados:=public.manifesto_transferencia_ucondo(uid,p_condominio_id,p_periodo,servicos_ordenados);
  select array_agg((d->>'id')::uuid order by d->>'id') into ids from jsonb_array_elements(dados) d;
  if p_leituras_ids is null or cardinality(p_leituras_ids)<>cardinality(ids)
     or not p_leituras_ids @> ids or not ids @> p_leituras_ids then
    raise exception using errcode='22023',message='Os dados do aplicativo diferem dos dados sincronizados. Atualize e confira antes de enviar.';
  end if;
  assinatura_calculada:=md5(dados::text);
  select * into resposta from public.transferencias_ucondo
    where user_id=uid and condominio_id=p_condominio_id and periodo=p_periodo and assinatura=assinatura_calculada;
  if found then
    -- A missing name failed before opening the browser. Permit an explicit retry
    -- only for that proven pre-send failure; uncertain or partial work is never reset.
    if resposta.status='despachada' and cardinality(resposta.trabalhos_ids)>0
      and (select count(*) from public.automacoes_fila j where j.id=any(resposta.trabalhos_ids)
        and j.user_id=uid and j.status='erro' and coalesce(j.unidades_processadas,0)=0
        and j.erro_mensagem like '%Condomínio sem nome oficial válido configurado para o uCondo.%')
          =cardinality(resposta.trabalhos_ids)
      and exists(select 1 from public.solicitacoes_lote l where l.id=resposta.solicitacao_id and l.status='erro') then
      update public.transferencias_ucondo set status='aguardando',solicitacao_id=null,
        trabalhos_ids='{}'::uuid[],mensagem=null where id=resposta.id returning * into resposta;
    end if;
    return resposta;
  end if;
  insert into public.transferencias_ucondo(user_id,condominio_id,condominio_nome,periodo,servicos,manifesto,assinatura)
    select uid,c.id,c.nome,p_periodo,servicos_ordenados,dados,assinatura_calculada
    from public.condominios c where c.id=p_condominio_id and c.user_id=uid returning * into resposta;
  return resposta;
end $function$;
