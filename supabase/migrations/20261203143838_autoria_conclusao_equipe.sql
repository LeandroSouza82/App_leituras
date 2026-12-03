-- Quem concluiu cada condomínio no mês, e os nomes das pessoas da equipe
-- para o app mostrar "Concluído por ..." e "Enviado por ...".

alter table public.leituras
  add column if not exists concluido_por uuid references auth.users(id) on delete set null;

-- O status do mês é um só por condomínio (gestor e convidados). Grava também quem marcou.
-- Apps antigos usam esta mesma função, então passam a registrar o autor sem atualizar.
create or replace function equipe_interna.equipe_status_leitura(p_condominio_id uuid, p_mes text, p_concluido boolean)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_administrador uuid;
begin
  if not equipe_interna.equipe_pode_acessar(p_condominio_id) then
    raise exception 'Esse condomínio não está disponível para sua conta.';
  end if;
  select user_id into strict v_administrador from public.condominios where id = p_condominio_id;
  insert into public.leituras (condominio_id, user_id, mes_referencia, concluido, data_conclusao, concluido_por)
    values (p_condominio_id, v_administrador, p_mes, p_concluido, case when p_concluido then now() end,
      case when p_concluido then auth.uid() end)
    on conflict (condominio_id, mes_referencia) do update
    set concluido = excluded.concluido, data_conclusao = excluded.data_conclusao,
        concluido_por = excluded.concluido_por;
end;
$function$;

-- Cards compartilhados: inclui quem concluiu. O valor continua sendo só o do leiturista.
create or replace function equipe_interna.equipe_listar_condominios_compartilhados(p_mes text)
 returns setof jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
    'id', c.id, 'user_id', c.user_id, 'nome', c.nome, 'nome_ucondo', c.nome_ucondo,
    'created_at', c.created_at, 'apartamentos', c.apartamentos,
    'dia_leitura', c.dia_leitura, 'tipo_leitura', c.tipo_leitura,
    'endereco', c.endereco, 'instrucoes_acesso', c.instrucoes_acesso,
    'telefone_sindico', c.telefone_sindico, 'latitude', c.latitude, 'longitude', c.longitude,
    'valor', v.valor,
    'leituras', case when l.mes_referencia is null then '[]'::jsonb
      else jsonb_build_array(jsonb_build_object('mes_referencia', l.mes_referencia, 'concluido', l.concluido,
        'concluido_por', l.concluido_por)) end
  )
  from public.condominios c
  left join equipe_interna.valores_leiturista v
    on v.condominio_id = c.id and v.leiturista_id = (select auth.uid())
  left join public.leituras l on l.condominio_id = c.id and l.mes_referencia = p_mes
  where c.user_id <> (select auth.uid()) and equipe_interna.equipe_pode_acessar(c.id)
    and not exists (
      select 1 from equipe_interna.condominios_ocultos o
      where o.condominio_id = c.id and o.leiturista_id = (select auth.uid())
    );
$function$;

-- Nomes das pessoas ligadas à conta: a própria, os convidados que aceitaram (para o gestor)
-- e os gestores que convidaram (para o convidado). Nome: perfil do app, depois o nome da
-- conta Google, depois o início do e-mail.
create or replace function equipe_interna.equipe_pessoas()
 returns table(id uuid, nome text)
 language sql
 stable security definer
 set search_path to ''
as $function$
  with pessoas as (
    select (select auth.uid()) as id
    union
    select cv.aceito_por from equipe_interna.convites cv
      where cv.administrador_id = (select auth.uid()) and cv.aceito_por is not null
    union
    select cv.administrador_id from equipe_interna.convites cv
      where cv.aceito_por = (select auth.uid()) and cv.aceito_em is not null
  )
  select p.id,
    coalesce(
      nullif(btrim(pf.nome), ''),
      (select nullif(btrim(coalesce(i.identity_data->>'full_name', i.identity_data->>'name')), '')
         from auth.identities i where i.user_id = p.id and i.provider = 'google'
         order by i.last_sign_in_at desc nulls last limit 1),
      split_part(u.email::text, '@', 1)
    )::text
  from pessoas p
  join auth.users u on u.id = p.id
  left join public.profiles pf on pf.id = p.id
  where p.id is not null;
$function$;

revoke all on function equipe_interna.equipe_pessoas() from public, anon;
grant execute on function equipe_interna.equipe_pessoas() to authenticated;

create or replace function public.equipe_pessoas()
 returns table(id uuid, nome text)
 language sql
 stable
 set search_path to ''
as $function$ select * from equipe_interna.equipe_pessoas(); $function$;

revoke all on function public.equipe_pessoas() from public, anon;
grant execute on function public.equipe_pessoas() to authenticated;
