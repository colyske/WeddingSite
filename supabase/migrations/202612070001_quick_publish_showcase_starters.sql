-- New showcase-based weddings start complete enough to publish after names and date.
-- Existing non-interactive weddings retain their current publication requirements.

create or replace function public.create_interactive_wedding(p_request_key uuid,p_input jsonb) returns jsonb
language plpgsql security definer set search_path = '' set row_security = off
as $$
declare result jsonb; wid uuid; existed boolean;
begin
  if auth.uid() is null then raise exception 'Sign in to create your wedding.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || p_request_key::text,0));
  existed := exists(select 1 from public.wedding_create_requests
    where client_owner_id=auth.uid() and request_key=p_request_key);
  result := public.create_wedding_from_starter(p_request_key,p_input);
  if existed then return result; end if;
  wid := (result->>'weddingId')::uuid;
  update public.weddings set interactive_creation=true,
    welcome_story=left(coalesce(p_input->>'welcomeStory',''),2000),
    revenue_features='{"giving":true,"sponsors":true,"featured_sponsors":true,"song_requests":true,"vip_seating":true}'::jsonb,
    starter_review_note=null
    where id=wid and client_owner_id=auth.uid();
  if not found then raise exception 'New wedding draft not found.'; end if;
  return result;
end $$;
revoke all on function public.create_interactive_wedding(uuid,jsonb) from public,anon;
grant execute on function public.create_interactive_wedding(uuid,jsonb) to authenticated;

create or replace function public.protect_interactive_revenue() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.interactive_creation and not new.interactive_creation then
    raise exception 'The creation experience cannot be changed.';
  end if;
  if new.interactive_creation then
    new.revenue_features := '{"giving":true,"sponsors":true,"featured_sponsors":true,"song_requests":true,"vip_seating":true}'::jsonb;
    if new.published_at is not null and not exists(
      select 1 from public.fundraising_streams where wedding_id=new.id and enabled
        and currency=new.currency and goal_minor>0) then
      raise exception 'Keep at least one visible fund with a positive goal in your wedding currency before publishing.';
    end if;
  end if;
  return new;
end $$;

create or replace function public.wedding_missing_content(w public.weddings) returns text[]
language plpgsql stable security definer set search_path = '' set row_security = off
as $$
declare missing text[] := '{}';
begin
  if nullif(btrim(w.couple_names), '') is null then missing := array_append(missing, 'couple-names'); end if;
  if w.slug is null or w.slug !~ '^[a-z0-9-]{3,80}$' then missing := array_append(missing, 'wedding-slug'); end if;
  if w.wedding_date is null then missing := array_append(missing, 'wedding-date'); end if;
  if w.interactive_creation then return missing; end if;
  if not exists (select 1 from public.venues v where v.wedding_id = w.id and v.kind <> 'pre')
      or exists (select 1 from public.venues v where v.wedding_id = w.id and
        (nullif(btrim(v.name), '') is null or v.event_date is null or v.event_time is null
          or nullif(btrim(v.address), '') is null)) then
    missing := array_append(missing, 'venues-section');
  end if;
  if nullif(btrim(w.welcome_story), '') is null then missing := array_append(missing, 'welcome-story'); end if;
  if w.cover_image_url is null or w.cover_image_url !~ '^https://[^[:space:]<>"]+$' then
    missing := array_append(missing, 'cover-image-url');
  end if;
  if nullif(btrim(w.guest_instructions), '') is null then missing := array_append(missing, 'guest-instructions'); end if;
  return missing;
end $$;
revoke all on function public.wedding_missing_content(public.weddings) from public,anon,authenticated;

create or replace function public.wedding_missing_publication_content(w public.weddings) returns text[]
language plpgsql stable security definer set search_path = '' set row_security = off
as $$
declare missing text[] := public.wedding_missing_content(w); has_fundraising_route boolean;
begin
  select exists (
    select 1
    from public.wedding_collection_capabilities c
    join public.platform_policies p on p.id
    where c.wedding_id = w.id and c.currency = w.currency
      and c.checked_at > now() - interval '2 minutes'
      and c.provider = any(p.enabled_payment_providers)
  ) and (
    (coalesce((w.revenue_features->>'giving')::boolean, false) and (
      exists (select 1 from public.registry_items r where r.wedding_id = w.id)
      or exists (select 1 from public.fundraising_streams f where f.wedding_id = w.id and f.enabled
        and f.currency = w.currency and f.goal_minor > 0)
    ))
    or (coalesce((w.revenue_features->>'sponsors')::boolean, false)
      and exists (select 1 from public.sponsor_tiers t where t.wedding_id = w.id))
    or (coalesce((w.revenue_features->>'vip_seating')::boolean, false)
      and exists (select 1 from public.vip_offers v where v.wedding_id = w.id
        and v.price_minor > 0 and v.seats_total > v.seats_sold))
    or coalesce((w.revenue_features->>'song_requests')::boolean, false)
  ) into has_fundraising_route;
  if not has_fundraising_route then missing := array_append(missing, 'fundraising-route'); end if;
  return missing;
end $$;
revoke all on function public.wedding_missing_publication_content(public.weddings) from public,anon,authenticated;

