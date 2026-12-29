-- Moedas da conta em coluna própria (antes ficavam dentro de "data"), para consultar e ordenar por SQL.
alter table public.players add column if not exists coins integer not null default 0 check (coins >= 0);

-- Quem já tinha moedas guardadas em "data" leva o saldo para a coluna; a cópia do JSON sai.
update public.players
   set coins = greatest(0, (data->>'coins')::integer),
       data = data - 'coins'
 where data ? 'coins' and jsonb_typeof(data->'coins') = 'number';
