-- Feralis: dados do jogo. Só o servidor do jogo lê e grava (chave secreta); o navegador não acessa estas tabelas.

-- Um registro por conta. O progresso inteiro (criaturas, bestiário, estatísticas, posição) fica em "data".
create table if not exists public.players (
  uid uuid primary key references auth.users (id) on delete cascade,
  nick text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists players_nick_key on public.players (lower(nick));

-- Túneis cavados no Mundo Aberto: cada linha é um nó [x, y, z]. São permanentes e de todos.
create table if not exists public.tunnels (
  id bigint generated always as identity primary key,
  x real not null,
  y real not null,
  z real not null,
  created_at timestamptz not null default now()
);

-- RLS ligado e sem políticas: as chaves públicas não leem nem gravam nada aqui.
alter table public.players enable row level security;
alter table public.tunnels enable row level security;

-- Modelos 3D das criaturas: leitura pública (o jogo baixa direto do Storage), escrita só com a chave secreta.
insert into storage.buckets (id, name, public) values ('models', 'models', true) on conflict (id) do update set public = true;
