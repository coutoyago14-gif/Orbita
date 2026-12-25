-- ORBITA ARCADE — correção de autorização do Supabase Realtime
-- Execute este arquivo no SQL Editor do projeto Supabase do ÓRBITA.
-- A função SECURITY DEFINER consulta a participação sem esbarrar nas políticas
-- RLS da própria tabela arcade_room_players.

create or replace function public.orbita_arcade_is_active_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
     and exists (
       select 1
         from public.arcade_room_players p
        where p.room_id = p_room_id
          and p.user_id = auth.uid()
          and p.status = 'joined'
     );
$$;

revoke all on function public.orbita_arcade_is_active_member(uuid) from public;
grant execute on function public.orbita_arcade_is_active_member(uuid) to authenticated;

drop policy if exists "arcade members receive signaling" on realtime.messages;
create policy "arcade members receive signaling"
on realtime.messages
for select
to authenticated
using (
  realtime.topic() like 'orbita-arcade-%'
  and public.orbita_arcade_is_active_member(
    substring(realtime.topic() from 15)::uuid
  )
);

drop policy if exists "arcade members send signaling" on realtime.messages;
create policy "arcade members send signaling"
on realtime.messages
for insert
to authenticated
with check (
  realtime.topic() like 'orbita-arcade-%'
  and public.orbita_arcade_is_active_member(
    substring(realtime.topic() from 15)::uuid
  )
);
