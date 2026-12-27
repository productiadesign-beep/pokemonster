-- O servidor do jogo (chave secreta = papel service_role) lê e grava; os papéis públicos não recebem nada.
grant usage on schema public to service_role;
grant select, insert, update, delete on public.players, public.tunnels to service_role;
grant usage, select on all sequences in schema public to service_role;
revoke all on public.players, public.tunnels from anon, authenticated;
