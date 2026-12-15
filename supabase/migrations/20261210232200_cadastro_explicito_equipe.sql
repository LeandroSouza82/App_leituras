-- Autoriza somente cadastros novos, vinculados ao convite escolhido na operação.
alter table equipe_interna.convites
  add column if not exists pode_cadastrar_condominio boolean not null default false;

create table equipe_interna.cadastros_autorizados (
  condominio_id uuid primary key references public.condominios(id) on delete cascade,
  convite_id uuid references equipe_interna.convites(id) on delete set null
);
alter table equipe_interna.cadastros_autorizados enable row level security;
revoke all on table equipe_interna.cadastros_autorizados from public, anon, authenticated;

create or replace function equipe_interna.equipe_permissoes_cadastro()
returns table(convite_id uuid, gestor_id uuid, gestor_nome text, permitido boolean, gerenciavel boolean)
language sql stable security definer set search_path = ''
as $$
  select cv.id, cv.administrador_id, p.nome, cv.pode_cadastrar_condominio,
    cv.administrador_id = (select auth.uid())
  from equipe_interna.convites cv
  left join public.profiles p on p.id = cv.administrador_id
  where cv.aceito_em is not null and cv.revogado_em is null
    and equipe_interna.equipe_e_administrador(cv.administrador_id)
    and (cv.administrador_id = (select auth.uid())
      or (cv.aceito_por = (select auth.uid()) and cv.pode_cadastrar_condominio));
$$;

create or replace function equipe_interna.equipe_permitir_cadastro(p_convite uuid, p_permitido boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update equipe_interna.convites cv set pode_cadastrar_condominio = coalesce(p_permitido, false)
  where cv.id = p_convite and cv.administrador_id = (select auth.uid())
    and cv.aceito_em is not null and cv.revogado_em is null
    and equipe_interna.equipe_e_administrador(cv.administrador_id);
  if not found then
    raise exception using errcode = '42501', message = 'Convite indisponível para esta conta.';
  end if;
end;
$$;

create or replace function equipe_interna.equipe_cadastrar_condominio(
  p_id uuid, p_convite uuid, p_cadastro jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_dono uuid;
  v_membro uuid := auth.uid();
  v_novo public.condominios;
  v_valor numeric := (p_cadastro->>'valor')::numeric;
  v_apartamentos integer := (p_cadastro->>'apartamentos')::integer;
  v_nome text := btrim(p_cadastro->>'nome');
  v_tipo text := p_cadastro->>'tipo_leitura';
  v_dia integer := (p_cadastro->>'dia_leitura')::integer;
  v_servico text := p_cadastro->>'servico_planilha';
  v_mes text := to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM');
begin
  select cv.administrador_id into v_dono from equipe_interna.convites cv
  where cv.id = p_convite and cv.aceito_por = v_membro and cv.aceito_em is not null
    and cv.revogado_em is null and cv.pode_cadastrar_condominio
    and equipe_interna.equipe_e_administrador(cv.administrador_id)
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'Cadastro autorizado somente para um convite ativo com permissão do gestor.';
  end if;
  if p_id is null or v_nome is null or length(v_nome) not between 1 and 200
    or v_apartamentos is null or v_apartamentos < 1 or v_valor is null or v_valor not between 0 and 9999999999.99
    or v_dia is null or v_dia not between 1 and 31
    or v_tipo is null or v_tipo not in ('Somente Água','Somente Gás','Energia Elétrica','Água e Gás',
      'Água e Energia','Gás e Energia','Água, Gás e Energia') then
    raise exception using errcode = '22023', message = 'Confira o nome, o serviço, as unidades e o valor individual.';
  end if;

  select c.* into v_novo from equipe_interna.cadastros_autorizados a
  join public.condominios c on c.id = a.condominio_id and c.user_id = v_dono
  where a.condominio_id = p_id and a.convite_id = p_convite;
  if not found then
    if p_cadastro ? 'unidades' and not coalesce((
      select count(*) = v_apartamentos and count(distinct lower(btrim(u->>'unidade'))) = v_apartamentos
        and bool_and(length(btrim(u->>'unidade')) > 0
          and (u->>'leituraAnterior' is null or (u->>'leituraAnterior')::numeric >= 0))
      from jsonb_array_elements(p_cadastro->'unidades') u
    ), false) then
      raise exception using errcode = '22023', message = 'A planilha deve conter unidades únicas e leituras válidas.';
    end if;
    if p_cadastro ? 'unidades' and not coalesce(
      (v_servico = 'AGUA' and v_tipo = 'Somente Água')
      or (v_servico = 'GAS' and v_tipo = 'Somente Gás')
      or (v_servico = 'ENERGIA' and v_tipo = 'Energia Elétrica'), false
    ) then
      raise exception using errcode = '22023', message = 'A planilha deve identificar um único serviço.';
    end if;

    insert into public.condominios (id, user_id, nome, tipo_leitura, apartamentos, valor,
      dia_leitura, endereco, instrucoes_acesso, telefone_sindico, nome_ucondo)
    values (p_id, v_dono, v_nome, v_tipo, v_apartamentos, 0,
      v_dia, p_cadastro->>'endereco', p_cadastro->>'instrucoes_acesso', p_cadastro->>'telefone_sindico',
      nullif(btrim(p_cadastro->>'nome_ucondo'), ''))
    returning * into v_novo;
    insert into equipe_interna.condominios_convidados (convite_id, condominio_id) values (p_convite, p_id);
    insert into equipe_interna.cadastros_autorizados (convite_id, condominio_id) values (p_convite, p_id);
    insert into equipe_interna.valores_leiturista (condominio_id, leiturista_id, valor) values (p_id, v_membro, v_valor);

    insert into public.unidades (condominio_id, nome, numero, identificador, status)
    select p_id, u.nome, u.nome, u.nome, 'pendente'
    from jsonb_array_elements(p_cadastro->'unidades') m
    cross join lateral (select btrim(m->>'unidade') nome) u;

    insert into public.unidades_leituras (condominio_nome, unidade, leitura_anterior, mes_referencia, leiturista_id, servico)
    select p_id::text, btrim(m->>'unidade'), (m->>'leituraAnterior')::numeric, v_mes, v_dono, v_servico
    from jsonb_array_elements(p_cadastro->'unidades') m
    where m->>'leituraAnterior' is not null;
  elsif not equipe_interna.equipe_pode_acessar(p_id) then
    raise exception using errcode = '42501', message = 'O acesso a este condomínio foi removido.';
  end if;

  return to_jsonb(v_novo) - 'valor' - 'leiturista_id' || jsonb_build_object('valor',
    (select v.valor from equipe_interna.valores_leiturista v where v.condominio_id = p_id and v.leiturista_id = v_membro));
end;
$$;

create or replace function public.equipe_permissoes_cadastro()
returns table(convite_id uuid, gestor_id uuid, gestor_nome text, permitido boolean, gerenciavel boolean)
language sql stable set search_path = ''
as $$ select * from equipe_interna.equipe_permissoes_cadastro(); $$;

create or replace function public.equipe_permitir_cadastro(p_convite uuid, p_permitido boolean)
returns void language sql set search_path = ''
as $$ select equipe_interna.equipe_permitir_cadastro(p_convite, p_permitido); $$;

create or replace function public.equipe_cadastrar_condominio(p_id uuid, p_convite uuid, p_cadastro jsonb)
returns jsonb language sql set search_path = ''
as $$ select equipe_interna.equipe_cadastrar_condominio(p_id, p_convite, p_cadastro); $$;

revoke all on function equipe_interna.equipe_permissoes_cadastro(), public.equipe_permissoes_cadastro(),
  equipe_interna.equipe_permitir_cadastro(uuid, boolean), public.equipe_permitir_cadastro(uuid, boolean),
  equipe_interna.equipe_cadastrar_condominio(uuid, uuid, jsonb), public.equipe_cadastrar_condominio(uuid, uuid, jsonb) from public, anon;
grant execute on function equipe_interna.equipe_permissoes_cadastro(), public.equipe_permissoes_cadastro(),
  equipe_interna.equipe_permitir_cadastro(uuid, boolean), public.equipe_permitir_cadastro(uuid, boolean),
  equipe_interna.equipe_cadastrar_condominio(uuid, uuid, jsonb), public.equipe_cadastrar_condominio(uuid, uuid, jsonb) to authenticated;
