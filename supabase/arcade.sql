-- ORBITA ARCADE — estrutura inicial de salas e assentos
-- Execute no Supabase SQL Editor do projeto ÓRBITA.
create table if not exists public.arcade_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title text not null default 'Super Bomberman 4',
  game_key text not null default 'super-bomberman-4',
  host_id uuid not null references auth.users(id) on delete cascade,
  is_private boolean not null default false,
  status text not null default 'waiting' check (status in ('waiting','playing','closed')),
  max_players int not null default 5 check (max_players between 2 and 5),
  created_at timestamptz not null default now()
);
create table if not exists public.arcade_room_players (
  room_id uuid not null references public.arcade_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seat int not null check (seat between 1 and 5),
  status text not null default 'joined' check (status in ('joined','left')),
  joined_at timestamptz not null default now(),
  primary key(room_id,user_id)
);
alter table public.arcade_room_players drop constraint if exists arcade_room_players_room_id_seat_key;
create unique index if not exists arcade_room_players_active_seat_idx on public.arcade_room_players(room_id,seat) where status='joined';
create index if not exists arcade_rooms_open_idx on public.arcade_rooms(status,created_at desc);
alter table public.arcade_rooms enable row level security;
alter table public.arcade_room_players enable row level security;
drop policy if exists "arcade rooms visible" on public.arcade_rooms;
create policy "arcade rooms visible" on public.arcade_rooms for select to authenticated using (status <> 'closed' and (not is_private or host_id=auth.uid()));
drop policy if exists "arcade host creates room" on public.arcade_rooms;
create policy "arcade host creates room" on public.arcade_rooms for insert to authenticated with check (host_id=auth.uid());
drop policy if exists "arcade host updates room" on public.arcade_rooms;
create policy "arcade host updates room" on public.arcade_rooms for update to authenticated using(host_id=auth.uid()) with check(host_id=auth.uid());
drop policy if exists "arcade players visible" on public.arcade_room_players;
create policy "arcade players visible" on public.arcade_room_players for select to authenticated using (exists(select 1 from public.arcade_rooms r where r.id=room_id and (not r.is_private or r.host_id=auth.uid())));
drop policy if exists "arcade player joins self" on public.arcade_room_players;
create policy "arcade player joins self" on public.arcade_room_players for insert to authenticated with check(user_id=auth.uid() and seat=1 and exists(select 1 from public.arcade_rooms r where r.id=room_id and r.host_id=auth.uid()));
drop policy if exists "arcade player leaves self" on public.arcade_room_players;
create policy "arcade player leaves self" on public.arcade_room_players for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create or replace function public.orbita_arcade_join_room(p_room_id uuid)
returns int language plpgsql security definer set search_path=public as $$
declare v_room public.arcade_rooms%rowtype; v_seat int;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select * into v_room from public.arcade_rooms where id=p_room_id and status='waiting' and not is_private for update;
  if not found then raise exception 'room unavailable'; end if;
  if exists(select 1 from public.arcade_room_players where room_id=p_room_id and user_id=auth.uid() and status='joined') then
    select seat into v_seat from public.arcade_room_players where room_id=p_room_id and user_id=auth.uid(); return v_seat;
  end if;
  select s into v_seat from generate_series(1,v_room.max_players) s
    where not exists(select 1 from public.arcade_room_players p where p.room_id=p_room_id and p.seat=s and p.status='joined')
    order by s limit 1;
  if v_seat is null then raise exception 'room full'; end if;
  insert into public.arcade_room_players(room_id,user_id,seat,status)
    values(p_room_id,auth.uid(),v_seat,'joined')
    on conflict(room_id,user_id) do update set seat=excluded.seat,status='joined',joined_at=now();
  return v_seat;
end; $$;
revoke all on function public.orbita_arcade_join_room(uuid) from public;
grant execute on function public.orbita_arcade_join_room(uuid) to authenticated;
grant select,insert,update on public.arcade_rooms to authenticated;
grant select,insert,update on public.arcade_room_players to authenticated;

-- Sinalização WebRTC privada: somente membros ativos da sala podem publicar/receber.
-- Execute este bloco após o SQL inicial do Arcade.
-- realtime.messages ja possui RLS gerenciado pelo Supabase; nao tente alterar a tabela.
drop policy if exists "arcade members receive signaling" on realtime.messages;
create policy "arcade members receive signaling"
on realtime.messages for select to authenticated
using (
  realtime.topic() like 'orbita-arcade-%'
  and exists (
    select 1 from public.arcade_room_players p
    where p.room_id = substring(realtime.topic() from 15)::uuid
      and p.user_id = auth.uid() and p.status = 'joined'
  )
);
drop policy if exists "arcade members send signaling" on realtime.messages;
create policy "arcade members send signaling"
on realtime.messages for insert to authenticated
with check (
  realtime.topic() like 'orbita-arcade-%'
  and exists (
    select 1 from public.arcade_room_players p
    where p.room_id = substring(realtime.topic() from 15)::uuid
      and p.user_id = auth.uid() and p.status = 'joined'
  )
);
