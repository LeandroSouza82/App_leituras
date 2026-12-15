-- Registra, para o gestor, a versão das leituras efetivamente enviada à AWS.
-- A foto só é autorizada quando o ID do objeto, o caminho e o autor coincidem.
create table equipe_interna.envios_ucondo_leituras_historicas (
  transferencia_id uuid not null references equipe_interna.envios_ucondo_historico_vinculado(transferencia_id) on delete cascade,
  leitura_id uuid not null,
  autor_id uuid not null,
  unidade text not null,
  servico text not null,
  leitura_atual numeric(14,4) not null,
  data_leitura timestamptz not null,
  dispensada boolean not null,
  objeto_foto_id uuid,
  caminho_foto text,
  referencia_foto text,
  primary key (transferencia_id, leitura_id),
  check (
    (objeto_foto_id is null and caminho_foto is null and referencia_foto is null)
    or (objeto_foto_id is not null and caminho_foto is not null and referencia_foto is not null)
  )
);

alter table equipe_interna.envios_ucondo_leituras_historicas enable row level security;
revoke all on table equipe_interna.envios_ucondo_leituras_historicas from public, anon, authenticated;
create index envios_ucondo_leituras_historicas_objeto_idx
  on equipe_interna.envios_ucondo_leituras_historicas(objeto_foto_id) where objeto_foto_id is not null;

create function equipe_interna.indexar_leituras_envio_historico(p_transferencia_id uuid)
returns integer
language plpgsql set search_path = ''
as $$
declare
  pedido public.transferencias_ucondo;
  total integer;
begin
  select p.* into strict pedido from public.transferencias_ucondo p
  join equipe_interna.envios_ucondo_historico_vinculado v on v.transferencia_id=p.id and v.conta_origem_id=p.user_id
    and v.condominio_origem_id=p.condominio_id
  where p.id=p_transferencia_id for share;

  insert into equipe_interna.envios_ucondo_leituras_historicas (
    transferencia_id, leitura_id, autor_id, unidade, servico, leitura_atual, data_leitura,
    dispensada, objeto_foto_id, caminho_foto, referencia_foto
  )
  select pedido.id, d.id, d.leiturista_id, m->>'unidade', m->>'servico', (m->>'leitura_atual')::numeric, d.data_leitura,
    coalesce(m->>'sem_medidor'='true',false), o.id, o.name, case when o.id is not null then m->>'foto_url' end
  from jsonb_array_elements(pedido.manifesto) m
  join public.leituras_detalhes d on d.id = case when (m->>'id') ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
    then (m->>'id')::uuid end
    and d.condominio_id=pedido.condominio_id and d.unidade_id=m->>'unidade' and d.servico=m->>'servico'
  left join storage.objects o on o.bucket_id='fotos_leituras' and o.owner_id=d.leiturista_id::text
    and d.foto_url=m->>'foto_url'
    and o.name=substring(m->>'foto_url' from '^https://[^/]+/storage/v1/object/public/fotos_leituras/([^?#]+)$')
  where to_char(d.data_leitura at time zone 'America/Sao_Paulo','YYYY-MM')=pedido.periodo
    and d.leiturista_id is not null
  on conflict (transferencia_id, leitura_id) do nothing;

  select count(*) into total from equipe_interna.envios_ucondo_leituras_historicas i where i.transferencia_id=pedido.id;
  if total <> pedido.total_leituras then
    raise exception using errcode='22023', message='A quantidade de leituras vinculadas não coincide com o manifesto autorizado.';
  end if;
  return total;
end;
$$;

revoke all on function equipe_interna.indexar_leituras_envio_historico(uuid) from public, anon, authenticated;

create function equipe_interna.pode_ler_foto_ucondo_historica(p_objeto uuid, p_caminho text, p_autor text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from equipe_interna.envios_ucondo_leituras_historicas i
    where i.objeto_foto_id=p_objeto and i.caminho_foto=p_caminho and i.autor_id::text=p_autor
      and equipe_interna.pode_ler_envio_ucondo_historico(i.transferencia_id)
  );
$$;

revoke all on function equipe_interna.pode_ler_foto_ucondo_historica(uuid,text,text) from public, anon;
grant execute on function equipe_interna.pode_ler_foto_ucondo_historica(uuid,text,text) to authenticated;

create policy equipe_fotos_ucondo_historicas_select on storage.objects for select to authenticated
  using (bucket_id='fotos_leituras' and equipe_interna.pode_ler_foto_ucondo_historica(id, name, owner_id));

alter policy equipe_fotos_legadas_select_guard on storage.objects using (
  bucket_id <> 'fotos_leituras'
  or equipe_interna.equipe_condominio_da_foto_legada(name) is null
  or equipe_interna.equipe_pode_acessar(equipe_interna.equipe_condominio_da_foto_legada(name))
  or equipe_interna.pode_ler_foto_ucondo_historica(id, name, owner_id)
);

alter policy equipe_fotos_select_guard on storage.objects using (
  bucket_id <> 'fotos_leituras' or name not like 'equipe/%'
  or equipe_interna.equipe_pode_acessar(equipe_interna.equipe_condominio_da_foto(name), true)
  or (split_part(name,'/',3)=(select auth.uid())::text
    and equipe_interna.equipe_pode_acessar(equipe_interna.equipe_condominio_da_foto(name)))
  or equipe_interna.pode_ler_foto_ucondo_historica(id, name, owner_id)
);

create function equipe_interna.equipe_leituras_ucondo_historicas(p_condominio uuid, p_autor uuid, p_mes text)
returns table(id uuid, unidade_id text, servico text, leitura_atual numeric, foto_url text, data_leitura timestamptz, dispensada boolean)
language sql stable security definer set search_path = ''
as $$
  select distinct on (i.leitura_id)
    i.leitura_id, i.unidade, i.servico, i.leitura_atual,
    case when o.id is not null then i.referencia_foto end,
    i.data_leitura, i.dispensada
  from equipe_interna.envios_ucondo_historico_vinculado v
  join equipe_interna.envios_ucondo_leituras_historicas i on i.transferencia_id=v.transferencia_id
  join public.transferencias_ucondo p on p.id=v.transferencia_id and p.periodo=p_mes
  left join storage.objects o on o.id=i.objeto_foto_id and o.bucket_id='fotos_leituras'
    and o.name=i.caminho_foto and o.owner_id=i.autor_id::text
  where v.condominio_gestor_id=p_condominio and v.gestor_id=(select auth.uid()) and i.autor_id=p_autor
    and equipe_interna.pode_ler_envio_ucondo_historico(v.transferencia_id)
  order by i.leitura_id,p.created_at desc;
$$;

create function public.equipe_leituras_ucondo_historicas(p_condominio uuid,p_autor uuid,p_mes text)
returns table(id uuid, unidade_id text, servico text, leitura_atual numeric, foto_url text, data_leitura timestamptz, dispensada boolean)
language sql stable set search_path = ''
as $$ select * from equipe_interna.equipe_leituras_ucondo_historicas(p_condominio,p_autor,p_mes); $$;

revoke all on function equipe_interna.equipe_leituras_ucondo_historicas(uuid,uuid,text),
  public.equipe_leituras_ucondo_historicas(uuid,uuid,text) from public, anon;
grant execute on function equipe_interna.equipe_leituras_ucondo_historicas(uuid,uuid,text),
  public.equipe_leituras_ucondo_historicas(uuid,uuid,text) to authenticated;
