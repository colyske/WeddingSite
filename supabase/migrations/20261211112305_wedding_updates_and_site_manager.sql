-- Wedding Updates and a narrowly scoped Website Manager role.
-- Existing helper roles, ownership, payouts, referral attribution and payment
-- workflows are unchanged.

create table if not exists public.wedding_updates (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 120),
  body text not null check (length(btrim(body)) between 1 and 5000),
  category text not null default 'announcement'
    check (category in ('announcement','fundraising','schedule','reminder','thank_you','other')),
  status text not null default 'draft' check (status in ('draft','published')),
  is_pinned boolean not null default false,
  action_key text not null default 'none'
    check (action_key in ('none','fund','registry','songs','sponsors','vip','rsvp','details')),
  published_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint wedding_updates_published_time check ((status = 'draft' and published_at is null) or (status = 'published' and published_at is not null))
);

create index if not exists wedding_updates_public_feed_idx
  on public.wedding_updates (wedding_id, is_pinned desc, published_at desc, created_at desc)
  where status = 'published';
create index if not exists wedding_updates_editor_idx
  on public.wedding_updates (wedding_id, updated_at desc);

create table if not exists public.wedding_update_audit (
  id uuid primary key default gen_random_uuid(),
  wedding_id uuid not null references public.weddings(id) on delete cascade,
  update_id uuid not null references public.wedding_updates(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('created','edited','published','unpublished')),
  created_at timestamptz not null default now()
);
-- Extend the existing role allowlists so the new role can be invited,
-- redeemed, and recorded in the existing audit trail.
alter table public.wedding_team_members
  drop constraint if exists wedding_team_members_role_check;
alter table public.wedding_team_members
  add constraint wedding_team_members_role_check
  check (role in ('checkin','usher','coordinator','rsvp_support','dj','site_manager'));

alter table public.wedding_team_invites
  drop constraint if exists wedding_team_invites_role_check;
alter table public.wedding_team_invites
  add constraint wedding_team_invites_role_check
  check (role in ('checkin','usher','coordinator','rsvp_support','dj','site_manager'));

alter table public.wedding_team_audit
  drop constraint if exists wedding_team_audit_role_check;
alter table public.wedding_team_audit
  add constraint wedding_team_audit_role_check
  check (role is null or role in ('checkin','usher','coordinator','rsvp_support','dj','site_manager'));

create index if not exists wedding_update_audit_wedding_idx
  on public.wedding_update_audit (wedding_id, created_at desc);

alter table public.wedding_updates enable row level security;
alter table public.wedding_update_audit enable row level security;
revoke all on public.wedding_updates from anon, authenticated;
revoke all on public.wedding_update_audit from anon, authenticated;

create or replace function public.create_wedding_team_invite(
  p_wedding_id uuid, p_role text, p_invitee_email text, p_token_hash text,
  p_expires_days integer default 7, p_grant_expires_at timestamptz default null,
  p_no_expiry boolean default false
) returns uuid
language plpgsql security definer set search_path = '' set row_security = off as $function$
declare v_id uuid; v_email text := lower(trim(coalesce(p_invitee_email, ''))); v_grant_expiry timestamptz;
begin
  if auth.uid() is null or not exists (
    select 1 from public.weddings w where w.id = p_wedding_id and w.client_owner_id = auth.uid()
  ) then raise exception 'Only the couple can manage this wedding team.'; end if;
  if p_role not in ('checkin','usher','coordinator','rsvp_support','dj','site_manager')
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 254
     or p_token_hash !~ '^[0-9a-f]{64}$' or p_expires_days not between 1 and 30 then
    raise exception 'Enter a valid helper role and email address.';
  end if;
  v_grant_expiry := public.wedding_team_grant_expiry(p_wedding_id, p_grant_expires_at, p_no_expiry);
  if v_grant_expiry <= now() then raise exception 'Helper access expiry must be in the future.'; end if;
  with revoked as (
    update public.wedding_team_invites set revoked_at = now()
    where wedding_id = p_wedding_id and invitee_email = v_email and role = p_role
      and revoked_at is null and consumed_at is null returning id, role
  )
  insert into public.wedding_team_audit (wedding_id, actor_id, action, role, invite_id)
    select p_wedding_id, auth.uid(), 'invite_revoked', role, id from revoked;
  insert into public.wedding_team_invites
    (wedding_id, role, invitee_email, token_hash, created_by, expires_at, grant_expires_at)
  values (p_wedding_id, p_role, v_email, p_token_hash, auth.uid(), now() + make_interval(days => p_expires_days), v_grant_expiry)
  returning id into v_id;
  insert into public.wedding_team_audit (wedding_id, actor_id, action, role, invite_id, expires_at)
    values (p_wedding_id, auth.uid(), 'invite_created', p_role, v_id, v_grant_expiry);
  return v_id;
end
$function$;

create or replace function public.get_wedding_team_workspace(p_wedding_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = '' set row_security = off as $function$
declare v_roles text[]; v_can_checkin boolean; v_can_roster boolean; v_can_support boolean; v_can_dj boolean; v_site_manager boolean;
begin
  if auth.uid() is null then raise exception 'Authentication required.'; end if;
  select coalesce(array_agg(m.role), '{}'::text[]) into v_roles
  from public.wedding_team_members m
  where m.wedding_id = p_wedding_id and m.user_id = auth.uid() and m.revoked_at is null
    and (m.expires_at is null or m.expires_at > now());
  if cardinality(v_roles) = 0 then raise exception 'Wedding team access denied.'; end if;
  v_can_checkin := v_roles && array['checkin','coordinator'];
  v_can_roster := v_roles && array['usher','coordinator'];
  v_can_support := v_roles @> array['rsvp_support'];
  v_can_dj := v_roles @> array['dj'];
  v_site_manager := v_roles @> array['site_manager'];
  return jsonb_build_object(
    'roles', to_jsonb(v_roles), 'can_check_in', v_can_checkin,
    'guests', case when v_can_roster then coalesce((select jsonb_agg(jsonb_build_object(
      'name', g.name, 'table_number', g.table_number,
      'rsvp_status', coalesce(r.attendance_status::text, g.rsvp_status), 'checked_in', r.checked_in_at is not null
    ) order by g.table_number nulls last, g.name) from public.guests g
      left join public.guest_rsvps r on r.wedding_id = g.wedding_id and lower(r.guest_email) = lower(g.email)
      where g.wedding_id = p_wedding_id), '[]'::jsonb) else '[]'::jsonb end,
    'rsvp_support', case when v_can_support then coalesce((select jsonb_agg(jsonb_build_object(
      'guest_name', r.guest_name, 'guest_email', r.guest_email, 'phone', r.phone,
      'attendance_status', r.attendance_status::text, 'plus_one_count', r.plus_one_count
    ) order by r.guest_name) from public.guest_rsvps r where r.wedding_id = p_wedding_id), '[]'::jsonb) else '[]'::jsonb end,
    'playlist', case when v_can_dj then coalesce((select jsonb_agg(jsonb_build_object(
      'song_title', b.song_title, 'artist_name', b.artist_name, 'rank_position', b.rank_position
    ) order by b.rank_position nulls last, b.created_at) from public.dj_song_bids b
      where b.wedding_id = p_wedding_id and b.payment_status = 'paid'), '[]'::jsonb) else '[]'::jsonb end,
    'site_content', case when v_site_manager then (select jsonb_build_object(
      'couple_names', w.couple_names, 'wedding_date', w.wedding_date,
      'welcome_story', w.welcome_story, 'cover_image_url', w.cover_image_url,
      'guest_instructions', w.guest_instructions, 'public_location', w.public_location,
      'attire_notes', w.attire_notes, 'travel_info', w.travel_info, 'faq', w.faq,
      'page_content', w.page_content,
      'venues', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id, 'name', v.name, 'event_time', v.event_time, 'event_date', v.event_date,
        'map_link', v.map_link, 'description', v.description, 'is_main', v.is_main,
        'kind', v.kind, 'address', v.address, 'sort_order', v.sort_order
      ) order by v.sort_order) from public.venues v where v.wedding_id = w.id), '[]'::jsonb)
    ) from public.weddings w where w.id = p_wedding_id) else null end,
    'can_manage_site', v_site_manager
  );
end
$function$;

create or replace function public.save_wedding_manager_site_content(p_wedding_id uuid, p_patch jsonb)
returns boolean language plpgsql security definer
set search_path = '' set row_security = off as $function$
declare v_is_owner boolean; item record;
begin
  if auth.uid() is null or jsonb_typeof(p_patch) is distinct from 'object' or octet_length(p_patch::text) > 24000 then raise exception 'Invalid website update.'; end if;
  if p_patch ? 'cover_image_url' and nullif(btrim(p_patch->>'cover_image_url'), '') is not null
     and left(lower(btrim(p_patch->>'cover_image_url')), 8) <> 'https://' then
    raise exception 'Wedding photos must use a public HTTPS URL.';
  end if;
  select exists(select 1 from public.weddings w where w.id = p_wedding_id and w.client_owner_id = auth.uid()) into v_is_owner;
  if not v_is_owner and not public.has_active_wedding_team_role(p_wedding_id, array['site_manager']) then
    raise exception 'Wedding website access denied.';
  end if;
  if p_patch - array['welcome_story','cover_image_url','guest_instructions','public_location','attire_notes','travel_info']::text[] <> '{}'::jsonb then
    raise exception 'This role cannot change that wedding setting.';
  end if;
  update public.weddings set
    welcome_story = case when p_patch ? 'welcome_story' then left(coalesce(p_patch->>'welcome_story',''), 2000) else welcome_story end,
    cover_image_url = case when p_patch ? 'cover_image_url' then nullif(left(p_patch->>'cover_image_url',2048),'') else cover_image_url end,
    guest_instructions = case when p_patch ? 'guest_instructions' then nullif(left(p_patch->>'guest_instructions',1000),'') else guest_instructions end,
    public_location = case when p_patch ? 'public_location' then nullif(left(p_patch->>'public_location',120),'') else public_location end,
    attire_notes = case when p_patch ? 'attire_notes' then nullif(left(p_patch->>'attire_notes',300),'') else attire_notes end,
    travel_info = case when p_patch ? 'travel_info' then nullif(left(p_patch->>'travel_info',4000),'') else travel_info end,
    updated_at = now()
  where id = p_wedding_id;
  return true;
end
$function$;

create or replace function public.get_wedding_updates_for_editor(p_wedding_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = '' set row_security = off as $function$
begin
  if auth.uid() is null or not (
    exists(select 1 from public.weddings w where w.id=p_wedding_id and w.client_owner_id=auth.uid())
    or public.has_active_wedding_team_role(p_wedding_id, array['site_manager'])
  ) then raise exception 'Wedding update access denied.'; end if;
  return coalesce((select jsonb_agg(to_jsonb(u) - 'created_by' - 'updated_by' order by u.is_pinned desc, u.updated_at desc)
    from public.wedding_updates u where u.wedding_id=p_wedding_id), '[]'::jsonb);
end
$function$;

create or replace function public.get_public_wedding_updates(p_slug text)
returns jsonb language sql stable security definer
set search_path = '' set row_security = off as $function$
  select coalesce((select jsonb_agg(jsonb_build_object(
    'id', u.id, 'title', u.title, 'body', u.body, 'category', u.category,
    'is_pinned', u.is_pinned, 'action_key', u.action_key, 'published_at', u.published_at
  ) order by u.is_pinned desc, u.published_at desc, u.created_at desc)
    from public.wedding_updates u join public.weddings w on w.id=u.wedding_id
    where lower(w.slug)=lower(p_slug) and w.published_at is not null and w.unpublished_at is null
      and w.archived_at is null and u.status='published'), '[]'::jsonb);
$function$;

create or replace function public.save_wedding_update(
  p_wedding_id uuid, p_update_id uuid, p_title text, p_body text,
  p_category text, p_status text, p_is_pinned boolean, p_action_key text
) returns uuid language plpgsql security definer
set search_path = '' set row_security = off as $function$
declare v_id uuid; v_old_status text; v_action text;
begin
  if auth.uid() is null or not (
    exists(select 1 from public.weddings w where w.id=p_wedding_id and w.client_owner_id=auth.uid())
    or public.has_active_wedding_team_role(p_wedding_id, array['site_manager'])
  ) then raise exception 'Wedding update access denied.'; end if;
  if length(btrim(coalesce(p_title,''))) not between 1 and 120
     or length(btrim(coalesce(p_body,''))) not between 1 and 5000
     or p_category not in ('announcement','fundraising','schedule','reminder','thank_you','other')
     or p_status not in ('draft','published')
     or p_action_key not in ('none','fund','registry','songs','sponsors','vip','rsvp','details') then
    raise exception 'Check the update title, message, category and action.';
  end if;
  if p_update_id is null then
    insert into public.wedding_updates (wedding_id,title,body,category,status,is_pinned,action_key,published_at,created_by,updated_by)
    values (p_wedding_id,btrim(p_title),btrim(p_body),p_category,p_status,p_is_pinned,p_action_key,
      case when p_status='published' then now() else null end,auth.uid(),auth.uid()) returning id into v_id;
    v_action := 'created';
  else
    select status into v_old_status from public.wedding_updates where id=p_update_id and wedding_id=p_wedding_id for update;
    if not found then raise exception 'Wedding update not found.'; end if;
    update public.wedding_updates set title=btrim(p_title),body=btrim(p_body),category=p_category,status=p_status,
      is_pinned=p_is_pinned,action_key=p_action_key,
      published_at=case when p_status='published' then coalesce(published_at,now()) else null end,
      updated_by=auth.uid(),updated_at=now()
    where id=p_update_id and wedding_id=p_wedding_id returning id into v_id;
    v_action := case when v_old_status <> p_status and p_status='published' then 'published'
      when v_old_status <> p_status and p_status='draft' then 'unpublished' else 'edited' end;
  end if;
  insert into public.wedding_update_audit (wedding_id,update_id,actor_id,action) values (p_wedding_id,v_id,auth.uid(),v_action);
  return v_id;
end
$function$;

revoke all on function public.create_wedding_team_invite(uuid,text,text,text,integer,timestamptz,boolean) from public, anon;
grant execute on function public.create_wedding_team_invite(uuid,text,text,text,integer,timestamptz,boolean) to authenticated;
revoke all on function public.get_wedding_team_workspace(uuid) from public, anon;
grant execute on function public.get_wedding_team_workspace(uuid) to authenticated;
revoke all on function public.save_wedding_manager_site_content(uuid,jsonb) from public, anon;
grant execute on function public.save_wedding_manager_site_content(uuid,jsonb) to authenticated;
revoke all on function public.get_wedding_updates_for_editor(uuid) from public, anon;
grant execute on function public.get_wedding_updates_for_editor(uuid) to authenticated;
revoke all on function public.get_public_wedding_updates(text) from public;
grant execute on function public.get_public_wedding_updates(text) to anon, authenticated;
revoke all on function public.save_wedding_update(uuid,uuid,text,text,text,text,boolean,text) from public, anon;
grant execute on function public.save_wedding_update(uuid,uuid,text,text,text,text,boolean,text) to authenticated;

