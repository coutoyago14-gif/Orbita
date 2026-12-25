-- ÓRBITA ARCADE — permitir que cada usuário encerre todas as salas que criou.
-- Execute este arquivo no SQL Editor do Supabase do projeto ÓRBITA.
create or replace function public.orbita_arcade_close_my_rooms()
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_closed integer;
begin
  if auth.uid() is null then
    raise exception 'authentication required';
  end if;

  update public.arcade_rooms
     set status = 'closed'
   where host_id = auth.uid()
     and status in ('waiting', 'playing');

  get diagnostics v_closed = row_count;
  return v_closed;
end;
$$;

revoke all on function public.orbita_arcade_close_my_rooms() from public;
grant execute on function public.orbita_arcade_close_my_rooms() to authenticated;
