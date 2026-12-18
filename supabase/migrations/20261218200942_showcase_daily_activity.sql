-- Isolated demonstration activity. The public API never exposes this table.
create table public.showcase_daily_activity (
  id uuid primary key default gen_random_uuid(),
  day date not null default ((now() at time zone 'Africa/Nairobi')::date),
  created_at timestamptz not null default now(),
  visitor_hash text not null,
  activity jsonb not null
);
create index showcase_daily_activity_day_idx on public.showcase_daily_activity(day, created_at desc);
create index showcase_daily_activity_visitor_idx on public.showcase_daily_activity(visitor_hash, created_at desc);
alter table public.showcase_daily_activity enable row level security;
revoke all on public.showcase_daily_activity from public, anon, authenticated;
grant select, insert, delete on public.showcase_daily_activity to service_role;

create function public.append_showcase_daily_activity(p_visitor text, p_activity jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare result_id uuid;
begin
  if p_visitor !~ '^[a-f0-9]{32}$' or jsonb_typeof(p_activity) <> 'object'
     or octet_length(p_activity::text) > 4096 then
    raise exception 'Invalid demo activity';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_visitor, 0));
  perform pg_catalog.pg_advisory_xact_lock(72849113);
  if (select count(*) from public.showcase_daily_activity
      where day = (now() at time zone 'Africa/Nairobi')::date) >= 1000 then
    return null;
  end if;
  if (select count(*) from public.showcase_daily_activity
      where visitor_hash = p_visitor and created_at > now() - interval '1 minute') >= 20 then
    return null;
  end if;
  delete from public.showcase_daily_activity where day < (now() at time zone 'Africa/Nairobi')::date;
  insert into public.showcase_daily_activity(visitor_hash, activity)
    values (p_visitor, p_activity) returning id into result_id;
  return result_id;
end;
$$;
revoke all on function public.append_showcase_daily_activity(text,jsonb) from public, anon, authenticated;
grant execute on function public.append_showcase_daily_activity(text,jsonb) to service_role;

