-- Optional, private fundraising experiences attached to existing campaigns.
create table public.fundraising_experiences (
  stream_id uuid primary key references public.fundraising_streams(id) on delete cascade,
  kind text not null check (kind in ('honeymoon','challenge','mosaic','bouquet','letters','unlocks')),
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  updated_at timestamptz not null default now()
);
create table public.fundraising_letters (
  contribution_id uuid primary key references public.contributions(id) on delete cascade,
  message text not null check (char_length(message) between 1 and 1000),
  created_at timestamptz not null default now()
);
alter table public.fundraising_experiences enable row level security;
alter table public.fundraising_letters enable row level security;
revoke all on public.fundraising_experiences, public.fundraising_letters from anon, authenticated;
grant all on public.fundraising_experiences, public.fundraising_letters to service_role;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fundraising-reveals','fundraising-reveals',false,1500000,array['image/webp'])
on conflict (id) do nothing;

-- Only verified payments affect the experience. No guest names or letters are returned.
create function public.fundraising_experience_totals(p_wedding_id uuid)
returns table(stream_id uuid, choice text, gifts bigint, amount_minor bigint)
language sql stable security invoker set search_path = ''
as $$
  select c.stream_id, coalesce(c.purchase_data->>'experienceChoice',''),
    count(*)::bigint, coalesce(sum(c.paid_amount_minor),0)::bigint
  from public.contributions c
  join public.fundraising_experiences e on e.stream_id = c.stream_id
  where c.wedding_id = p_wedding_id and c.purchase_action = 'fundraiser'
    and c.payment_status = 'paid' and c.verified_provider_payment
  group by c.stream_id, coalesce(c.purchase_data->>'experienceChoice','');
$$;
revoke all on function public.fundraising_experience_totals(uuid) from public, anon, authenticated;
grant execute on function public.fundraising_experience_totals(uuid) to service_role;
