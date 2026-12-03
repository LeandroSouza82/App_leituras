-- Controle de versão do app Android.
-- versao_minima_codigo: abaixo disso o app (1.2.21+) mostra a tela de atualização obrigatória
--   e o aceite de convite responde 'atualizar_app'.
-- versao_atual_codigo/nome/url_apk: versão mais nova publicada; o app mostra um aviso que pode
--   ser fechado, e a página do convite usa este link para o botão de baixar.
-- Para publicar uma versão nova, basta atualizar a linha 'android' (service_role / painel do Supabase).
create table public.app_versao (
  plataforma text primary key check (plataforma = 'android'),
  versao_minima_codigo integer not null check (versao_minima_codigo > 0),
  versao_atual_codigo integer not null,
  versao_atual_nome text not null check (versao_atual_nome ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  url_apk text not null check (url_apk ~ '^https://'),
  atualizado_em timestamptz not null default now(),
  check (versao_atual_codigo >= versao_minima_codigo)
);

alter table public.app_versao enable row level security;
revoke all on public.app_versao from anon, authenticated;
grant select on public.app_versao to anon, authenticated;
create policy app_versao_leitura_publica on public.app_versao for select to anon, authenticated using (true);

insert into public.app_versao (plataforma, versao_minima_codigo, versao_atual_codigo, versao_atual_nome, url_apk)
values ('android', 33, 33, '1.2.20',
  'https://github.com/LeandroSouza82/App_leituras/releases/download/v1.2.20/Fast-Leituras-1.2.20.apk');

-- Aceite de convite que conhece a versão do app (usado a partir da 1.2.21).
-- Versão conhecida e abaixo da mínima: não consome o convite e pede atualização.
-- Versão desconhecida (null, ex.: navegador) segue o fluxo normal.
-- As versões até a 1.2.20 continuam usando equipe_aceitar_convite(p_token), sem mudança.
create or replace function public.equipe_aceitar_convite_v2(p_token text, p_versao_codigo integer)
 returns text
 language plpgsql
 set search_path to ''
as $function$
declare
  v_minima integer;
begin
  if p_versao_codigo is not null then
    select versao_minima_codigo into v_minima from public.app_versao where plataforma = 'android';
    if v_minima is not null and p_versao_codigo < v_minima then
      return 'atualizar_app';
    end if;
  end if;
  return equipe_interna.equipe_aceitar_convite(p_token);
end;
$function$;

revoke all on function public.equipe_aceitar_convite_v2(text, integer) from public, anon;
grant execute on function public.equipe_aceitar_convite_v2(text, integer) to authenticated;
