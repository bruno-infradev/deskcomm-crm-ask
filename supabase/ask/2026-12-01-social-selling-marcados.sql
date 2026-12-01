-- Desfazer: drop table public.social_selling_perfis_marcados;
-- Perfis que um vendedor marcou como "Já abordei" ou "Não é o perfil" na busca (Bruno, 01/12/2026). Nunca mais voltam em busca de ninguém.
begin;
create table if not exists public.social_selling_perfis_marcados (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  username text not null check (length(username) between 1 and 60),
  user_id uuid references auth.users(id) on delete set null,
  motivo text not null check (motivo in ('abordado','excluido')),
  nome text not null default '' check (length(nome) <= 200),
  created_at timestamptz not null default now(),
  primary key (organization_id, username)
);
alter table public.social_selling_perfis_marcados enable row level security;
commit;
