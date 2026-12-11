-- Manual facilitator M-Pesa payout tracking.
-- Commission is calculated at the contribution-level rate already disclosed to facilitators.
-- This workflow never draws from a wedding balance and never calls the M-Pesa API.

create table public.facilitator_payout_requests (
  id uuid primary key default extensions.gen_random_uuid(),
  request_key uuid not null unique,
  facilitator_id uuid not null references public.referral_accounts(user_id) on delete restrict,
  amount_minor bigint not null check (amount_minor > 0 and amount_minor <= 9007199254740991),
  currency text not null check (currency = 'KES'),
  recipient_name text not null check (length(btrim(recipient_name)) between 2 and 120),
  mpesa_number text not null check (mpesa_number ~ '^[0-9]{8,15}$'),
  recipient_hash text not null check (recipient_hash ~ '^[0-9a-f]{64}$'),
  requested_by uuid not null references public.profiles(id) on delete restrict,
  requested_at timestamptz not null default clock_timestamp()
);

create table public.facilitator_payout_events (
  id bigint generated always as identity primary key,
  payout_id uuid not null references public.facilitator_payout_requests(id) on delete restrict,
  action_key uuid not null unique,
  state text not null check (state in ('requested','hold','processing','paid','cancelled')),
  reason text check (reason in ('recipient_check','commission_review','operator_unavailable','outcome_uncertain','other_review')),
  transaction_reference text check (transaction_reference is null or transaction_reference ~ '^[A-Z0-9][A-Z0-9._:-]{0,119}$'),
  actor_id uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  check ((state = 'hold') = (reason is not null)),
  check ((state = 'paid') = (transaction_reference is not null))
);
create unique index facilitator_payout_reference_unique
  on public.facilitator_payout_events (transaction_reference) where transaction_reference is not null;

alter table public.facilitator_payout_requests enable row level security;
alter table public.facilitator_payout_events enable row level security;
revoke all on public.facilitator_payout_requests, public.facilitator_payout_events from public, anon, authenticated, service_role;
create trigger facilitator_payout_request_immutable before update or delete
  on public.facilitator_payout_requests for each row execute function public.manual_payout_immutable();
create trigger facilitator_payout_event_immutable before update or delete
  on public.facilitator_payout_events for each row execute function public.manual_payout_immutable();

create function public.facilitator_payout_state(p_id uuid) returns text
language sql stable security definer set search_path='' as $$
  select state from public.facilitator_payout_events where payout_id=p_id order by id desc limit 1
$$;

create function public.facilitator_commission_earned(p_user uuid, p_currency text) returns numeric
language sql stable security definer set search_path='' as $$
  select coalesce(sum(b.held_estimate_minor),0)::numeric
  from public.referral_attributions a
  join public.referral_balances b on b.wedding_id=a.wedding_id
  where a.referrer_id=p_user and b.currency=p_currency
$$;

create function public.facilitator_payout_submit(
  p_key uuid, p_user uuid, p_amount bigint, p_currency text, p_recipient_hash text, p_confirmed boolean
) returns uuid
language plpgsql security definer set search_path='' set row_security=off as $$
declare a public.referral_accounts; prior public.facilitator_payout_requests; result uuid;
  current_hash text; earned numeric; committed numeric;
begin
  perform pg_advisory_xact_lock(71110001);
  if public.current_platform_role() not in ('owner','superadmin') then raise exception 'FACILITATOR_PAYOUT: Leadership access required.'; end if;
  if auth.uid() is null or p_key is null or p_user is null or p_amount is null or p_amount<=0
    or p_amount>9007199254740991 or p_currency is distinct from 'KES' or p_confirmed is distinct from true then
    raise exception 'FACILITATOR_PAYOUT: Confirm a valid KES amount and recipient.'; end if;
  select * into prior from public.facilitator_payout_requests where request_key=p_key;
  if found then
    if (prior.facilitator_id,prior.amount_minor,prior.currency,prior.recipient_hash)
       is distinct from (p_user,p_amount,p_currency,p_recipient_hash) then
      raise exception 'FACILITATOR_PAYOUT: Request retry changed. Refresh payout history.'; end if;
    return prior.id;
  end if;
  select * into a from public.referral_accounts where user_id=p_user for share;
  if not found or length(btrim(coalesce(a.facilitator_full_name,''))) not between 2 and 120
    or coalesce(a.mpesa_number,'') !~ '^[0-9]{8,15}$' then
    raise exception 'FACILITATOR_PAYOUT: Save a full name and valid M-Pesa number in the facilitator profile first.'; end if;
  current_hash:=encode(extensions.digest(jsonb_build_object('name',a.facilitator_full_name,'phone',a.mpesa_number)::text,'sha256'),'hex');
  if p_recipient_hash is distinct from current_hash then
    raise exception 'FACILITATOR_PAYOUT: Recipient details changed. Refresh and confirm the current number.'; end if;
  earned:=public.facilitator_commission_earned(p_user,p_currency);
  select coalesce(sum(r.amount_minor) filter(where public.facilitator_payout_state(r.id)='paid'),0)
       + coalesce(sum(r.amount_minor) filter(where public.facilitator_payout_state(r.id) in ('requested','processing','hold')),0)
    into committed from public.facilitator_payout_requests r
    where r.facilitator_id=p_user and r.currency=p_currency;
  if p_amount::numeric>greatest(earned::numeric-committed,0) then
    raise exception 'FACILITATOR_PAYOUT: Amount exceeds earned commission available after recorded and pending payouts.'; end if;
  insert into public.facilitator_payout_requests(request_key,facilitator_id,amount_minor,currency,
    recipient_name,mpesa_number,recipient_hash,requested_by)
    values(p_key,p_user,p_amount,p_currency,a.facilitator_full_name,a.mpesa_number,current_hash,auth.uid())
    returning id into result;
  insert into public.facilitator_payout_events(payout_id,action_key,state,actor_id)
    values(result,p_key,'requested',auth.uid());
  return result;
end $$;

create function public.facilitator_payout_action(
  p_id uuid, p_key uuid, p_action text, p_reason text, p_reference text,
  p_recipient_confirmed boolean, p_confirmed boolean
) returns jsonb
language plpgsql security definer set search_path='' set row_security=off as $$
declare r public.facilitator_payout_requests; current_state text; ref text:=upper(btrim(coalesce(p_reference,'')));
  old public.facilitator_payout_events; collision boolean;
begin
  if public.current_platform_role() not in ('owner','superadmin') then raise exception 'FACILITATOR_PAYOUT: Leadership access required.'; end if;
  select * into strict r from public.facilitator_payout_requests where id=p_id for update;
  if p_key is null or p_confirmed is distinct from true or p_recipient_confirmed is null
    or p_action not in ('hold','processing','paid','cancelled')
    or (p_action='hold' and p_reason not in ('recipient_check','commission_review','operator_unavailable','outcome_uncertain','other_review'))
    or (p_action<>'hold' and p_reason is not null)
    or (p_action<>'paid' and p_reference is not null)
    or (p_action<>'paid' and p_recipient_confirmed) then
    raise exception 'FACILITATOR_PAYOUT: Invalid confirmed action.'; end if;
  select * into old from public.facilitator_payout_events where action_key=p_key;
  if found then
    if old.payout_id<>p_id or old.state<>p_action or old.reason is distinct from p_reason
      or old.transaction_reference is distinct from case when p_action='paid' then ref else null end
      or old.actor_id<>auth.uid() then raise exception 'FACILITATOR_PAYOUT: Action retry changed. Refresh history; do not resend.'; end if;
    return jsonb_build_object('state',public.facilitator_payout_state(p_id),'replayed',true);
  end if;
  current_state:=public.facilitator_payout_state(p_id);
  if current_state in ('paid','cancelled') then raise exception 'FACILITATOR_PAYOUT: Terminal record cannot be changed.'; end if;
  if p_action='processing' then
    if current_state<>'requested' or p_recipient_confirmed is distinct from true then
      raise exception 'FACILITATOR_PAYOUT: Confirm the unchanged facilitator name and M-Pesa number before processing.'; end if;
    if exists(select 1 from public.referral_accounts a where a.user_id=r.facilitator_id
      and encode(extensions.digest(jsonb_build_object('name',a.facilitator_full_name,'phone',a.mpesa_number)::text,'sha256'),'hex') is distinct from r.recipient_hash) then
      raise exception 'FACILITATOR_PAYOUT: Recipient profile changed. Cancel this request and create a new one after review.'; end if;
  elsif p_action='paid' then
    if current_state not in ('processing','hold') or p_recipient_confirmed is distinct from true
      or ref !~ '^[A-Z0-9][A-Z0-9._:-]{0,119}$' then
      raise exception 'FACILITATOR_PAYOUT: Confirm the completed transfer recipient and enter its actual M-Pesa transaction reference.'; end if;
    collision:=exists(select 1 from public.facilitator_payout_events where transaction_reference=ref)
      or exists(select 1 from public.simple_payout_receipts where provider='daraja' and transaction_reference=ref)
      or exists(select 1 from public.manual_payout_receipts where provider='daraja' and transaction_reference=ref)
      or exists(select 1 from public.b2c_callback_events where kind='result' and evidence->>'result_code'='0'
        and upper(evidence->>'transaction_id')=ref);
    if collision then
      insert into public.facilitator_payout_events(payout_id,action_key,state,reason,actor_id)
        values(p_id,p_key,'hold','outcome_uncertain',auth.uid());
      return jsonb_build_object('state','hold','conflict',true,'message','Reference already used; hold the record and verify the M-Pesa transaction. Do not resend.');
    end if;
  elsif p_action='cancelled' and current_state<>'requested' then
    raise exception 'FACILITATOR_PAYOUT: Only a request not yet in processing can be cancelled.'; end if;
  insert into public.facilitator_payout_events(payout_id,action_key,state,reason,transaction_reference,actor_id)
    values(p_id,p_key,p_action,p_reason,case when p_action='paid' then ref else null end,auth.uid());
  return jsonb_build_object('state',p_action,'recorded',true);
end $$;

create function public.facilitator_manual_payout_workspace() returns jsonb
language plpgsql stable security definer set search_path='' set row_security=off as $$
begin
  if public.current_platform_role() not in ('owner','superadmin') then raise exception 'Leadership access required.'; end if;
  return jsonb_build_object(
    'facilitators',coalesce((select jsonb_agg(jsonb_build_object(
      'user_id',a.user_id,'full_name',a.facilitator_full_name,'mpesa_number',a.mpesa_number,'opted_in',a.opted_in,
      'recipient_hash',encode(extensions.digest(jsonb_build_object('name',a.facilitator_full_name,'phone',a.mpesa_number)::text,'sha256'),'hex'),
      'balances',coalesce((select jsonb_agg(jsonb_build_object(
        'currency',x.currency,'earned_minor',x.earned_minor::text,'paid_minor',x.paid_minor::text,
        'reserved_minor',x.reserved_minor::text,'available_minor',greatest(x.earned_minor-x.paid_minor-x.reserved_minor,0)::text)
        order by x.currency) from (
          select b.currency::text currency,sum(b.held_estimate_minor)::numeric earned_minor,
            coalesce((select sum(r.amount_minor) from public.facilitator_payout_requests r
              where r.facilitator_id=a.user_id and r.currency=b.currency and public.facilitator_payout_state(r.id)='paid'),0)::numeric paid_minor,
            coalesce((select sum(r.amount_minor) from public.facilitator_payout_requests r
              where r.facilitator_id=a.user_id and r.currency=b.currency and public.facilitator_payout_state(r.id) in ('requested','processing','hold')),0)::numeric reserved_minor
          from public.referral_attributions at join public.referral_balances b on b.wedding_id=at.wedding_id
          where at.referrer_id=a.user_id group by b.currency
        ) x),'[]'::jsonb),
      'payouts',coalesce((select jsonb_agg(jsonb_build_object(
        'id',r.id,'amount_minor',r.amount_minor::text,'currency',r.currency,'recipient_name',r.recipient_name,
        'mpesa_number',r.mpesa_number,'requested_at',r.requested_at,'status',public.facilitator_payout_state(r.id),
        'transaction_reference',(select e.transaction_reference from public.facilitator_payout_events e
          where e.payout_id=r.id and e.state='paid' order by e.id desc limit 1),
        'history',(select jsonb_agg(jsonb_build_object('state',e.state,'reason',e.reason,'actor_id',e.actor_id,'at',e.created_at) order by e.id)
          from public.facilitator_payout_events e where e.payout_id=r.id))
        order by r.requested_at desc) from public.facilitator_payout_requests r where r.facilitator_id=a.user_id),'[]'::jsonb)
    ) order by a.facilitator_full_name) from public.referral_accounts a),'[]'::jsonb)
  );
end $$;

create function public.facilitator_manual_payout_summary() returns jsonb
language plpgsql stable security definer set search_path='' set row_security=off as $$
begin
  if auth.uid() is null then raise exception 'Referral authentication required.'; end if;
  return jsonb_build_object(
    'balances',coalesce((select jsonb_agg(jsonb_build_object(
      'currency',x.currency,'earned_minor',x.earned_minor::text,'paid_minor',x.paid_minor::text,
      'reserved_minor',x.reserved_minor::text,'available_minor',greatest(x.earned_minor-x.paid_minor-x.reserved_minor,0)::text)
      order by x.currency) from (
        select b.currency::text currency,sum(b.held_estimate_minor)::bigint earned_minor,
          coalesce((select sum(r.amount_minor) from public.facilitator_payout_requests r
            where r.facilitator_id=auth.uid() and r.currency=b.currency and public.facilitator_payout_state(r.id)='paid'),0)::bigint paid_minor,
          coalesce((select sum(r.amount_minor) from public.facilitator_payout_requests r
            where r.facilitator_id=auth.uid() and r.currency=b.currency and public.facilitator_payout_state(r.id) in ('requested','processing','hold')),0)::bigint reserved_minor
        from public.referral_attributions a join public.referral_balances b on b.wedding_id=a.wedding_id
        where a.referrer_id=auth.uid() group by b.currency
      ) x),'[]'::jsonb),
    'payouts',coalesce((select jsonb_agg(jsonb_build_object('amount_minor',r.amount_minor::text,'currency',r.currency,
      'requested_at',r.requested_at,'status',public.facilitator_payout_state(r.id),
      'transaction_reference',(select e.transaction_reference from public.facilitator_payout_events e where e.payout_id=r.id and e.state='paid' order by e.id desc limit 1))
      order by r.requested_at desc) from public.facilitator_payout_requests r where r.facilitator_id=auth.uid()),'[]'::jsonb)
  );
end $$;

create or replace function public.admin_user_facilitator_metrics(p_user_ids uuid[])
returns table (user_id uuid, facilitator_status text, referred_wedding_count bigint, facilitator_earnings jsonb)
language plpgsql stable security definer set search_path='' set row_security=off as $function$
begin
  perform public.require_staff('admin');
  if p_user_ids is null or cardinality(p_user_ids)>500 then raise exception 'Invalid user list.'; end if;
  return query
  with requested as (
    select distinct x.user_id from unnest(p_user_ids) x(user_id) where x.user_id is not null
  ), accounts as (
    select ra.user_id,ra.opted_in from public.referral_accounts ra join requested r on r.user_id=ra.user_id
  ), attributed as (
    select a.referrer_id,a.wedding_id from public.referral_attributions a join requested r on r.user_id=a.referrer_id
  ), wedding_counts as (
    select a.referrer_id,count(distinct a.wedding_id)::bigint total from attributed a group by a.referrer_id
  ), earned_by_currency as (
    select a.referrer_id,b.currency::text currency,sum(b.held_estimate_minor)::numeric earned_minor
    from attributed a join public.referral_balances b on b.wedding_id=a.wedding_id
    group by a.referrer_id,b.currency
  ), paid_by_currency as (
    select r.facilitator_id,r.currency,sum(r.amount_minor)::numeric paid_minor
    from public.facilitator_payout_requests r where public.facilitator_payout_state(r.id)='paid'
    group by r.facilitator_id,r.currency
  ), reserved_by_currency as (
    select r.facilitator_id,r.currency,sum(r.amount_minor)::numeric reserved_minor
    from public.facilitator_payout_requests r where public.facilitator_payout_state(r.id) in ('requested','processing','hold')
    group by r.facilitator_id,r.currency
  ), earnings as (
    select e.referrer_id,jsonb_agg(jsonb_build_object(
      'currency',e.currency,
      'amount_minor',greatest(e.earned_minor-coalesce(p.paid_minor,0)-coalesce(r.reserved_minor,0),0)::text,
      'earned_minor',e.earned_minor::text,
      'paid_minor',coalesce(p.paid_minor,0)::text,
      'reserved_minor',coalesce(r.reserved_minor,0)::text
    ) order by e.currency) balances
    from earned_by_currency e
    left join paid_by_currency p on p.facilitator_id=e.referrer_id and p.currency=e.currency
    left join reserved_by_currency r on r.facilitator_id=e.referrer_id and r.currency=e.currency
    group by e.referrer_id
  )
  select r.user_id,
    case when ac.user_id is null then 'No' when ac.opted_in then 'Active' else 'Paused' end,
    coalesce(wc.total,0)::bigint,coalesce(e.balances,'[]'::jsonb)
  from requested r left join accounts ac on ac.user_id=r.user_id
  left join wedding_counts wc on wc.referrer_id=r.user_id left join earnings e on e.referrer_id=r.user_id;
end $function$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('facilitator_payout_state','facilitator_commission_earned',
      'facilitator_payout_submit','facilitator_payout_action','facilitator_manual_payout_workspace',
      'facilitator_manual_payout_summary','admin_user_facilitator_metrics')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role',f.signature);
  end loop;
end $$;
grant execute on function public.facilitator_payout_submit(uuid,uuid,bigint,text,text,boolean) to authenticated;
grant execute on function public.facilitator_payout_action(uuid,uuid,text,text,text,boolean,boolean) to authenticated;
grant execute on function public.facilitator_manual_payout_workspace() to authenticated;
grant execute on function public.facilitator_manual_payout_summary() to authenticated;

grant execute on function public.admin_user_facilitator_metrics(uuid[]) to authenticated;


-- A Treasurer may receive a couple-requested manual payout without gaining access
-- to wedding balances, KYC records, or payout controls.
alter table public.wedding_team_invites drop constraint wedding_team_invites_role_check;
alter table public.wedding_team_invites add constraint wedding_team_invites_role_check
  check (role in ('checkin','usher','coordinator','rsvp_support','dj','site_manager','treasurer'));
alter table public.wedding_team_members drop constraint wedding_team_members_role_check;
alter table public.wedding_team_members add constraint wedding_team_members_role_check
  check (role in ('checkin','usher','coordinator','rsvp_support','dj','site_manager','treasurer'));
alter table public.simple_payout_requests drop constraint simple_payout_requests_partner_slot_check;
alter table public.simple_payout_requests add constraint simple_payout_requests_partner_slot_check
  check (partner_slot in (1,2,3));

create table public.wedding_treasurer_payout_profiles (
  wedding_id uuid primary key references public.weddings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  full_name text not null check (length(btrim(full_name)) between 2 and 120),
  mpesa_phone text not null check (mpesa_phone ~ '^254[17][0-9]{8}$'),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.wedding_treasurer_payout_profiles enable row level security;
revoke all on public.wedding_treasurer_payout_profiles from public, anon, authenticated, service_role;

create function public.get_wedding_treasurer_payout_profile(p_wedding_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' set row_security=off as $$
begin
  if auth.uid() is null or not exists(
    select 1 from public.wedding_team_members m
    where m.wedding_id=p_wedding_id and m.user_id=auth.uid() and m.role='treasurer'
      and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())
  ) then raise exception 'Treasurer role required.'; end if;
  return (select jsonb_build_object('full_name',p.full_name,'mpesa_phone',p.mpesa_phone)
    from public.wedding_treasurer_payout_profiles p
    where p.wedding_id=p_wedding_id and p.user_id=auth.uid());
end $$;

create function public.save_wedding_treasurer_payout_profile(
  p_wedding_id uuid,p_full_name text,p_mpesa_phone text,p_confirmed boolean
) returns jsonb language plpgsql security definer set search_path='' set row_security=off as $$
declare v_name text:=btrim(coalesce(p_full_name,'')); v_phone text;
begin
  if auth.uid() is null or p_confirmed is distinct from true
    or not exists(select 1 from public.wedding_team_members m
      where m.wedding_id=p_wedding_id and m.user_id=auth.uid() and m.role='treasurer'
        and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())) then
    raise exception 'Treasurer role required; accept the couple invitation first.';
  end if;
  if coalesce(p_mpesa_phone,'') !~ '^\\+?[0-9][0-9 ()-]{6,22}
  if v_phone ~ '^0[17][0-9]{8}$' then v_phone:='254'||substr(v_phone,2); end if;
  if length(v_name) not between 2 and 120 or v_phone !~ '^254[17][0-9]{8}$' then
    raise exception 'Enter your full name and a valid Kenyan M-Pesa number.';
  end if;
  perform public.simple_payout_lock(p_wedding_id);
  if exists(select 1 from public.simple_payout_requests r where r.wedding_id=p_wedding_id
    and r.partner_slot=3 and public.simple_payout_state(r.id) not in ('paid','cancelled')) then
    raise exception 'Treasurer details cannot change while a payout request is active. Resolve or cancel it first.';
  end if;
  insert into public.wedding_treasurer_payout_profiles(wedding_id,user_id,full_name,mpesa_phone,updated_at)
    values(p_wedding_id,auth.uid(),v_name,v_phone,clock_timestamp())
    on conflict(wedding_id) do update set user_id=excluded.user_id,full_name=excluded.full_name,
      mpesa_phone=excluded.mpesa_phone,updated_at=clock_timestamp();
  return jsonb_build_object('full_name',v_name,'mpesa_phone',v_phone);
end $$;

create or replace function public.create_wedding_team_invite(
  p_wedding_id uuid,p_role text,p_invitee_email text,p_token_hash text,
  p_expires_days integer default 7,p_grant_expires_at timestamptz default null,p_no_expiry boolean default false
) returns uuid language plpgsql security definer set search_path='' set row_security=off as $$
declare v_id uuid; v_email text:=lower(trim(coalesce(p_invitee_email,''))); v_grant_expiry timestamptz;
begin
  if auth.uid() is null or not exists(select 1 from public.weddings w
    where w.id=p_wedding_id and w.client_owner_id=auth.uid()) then
    raise exception 'Only the couple can manage this wedding team.';
  end if;
  if p_role not in ('checkin','usher','coordinator','rsvp_support','dj','site_manager','treasurer')
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email)>254
     or p_token_hash !~ '^[0-9a-f]{64}$' or p_expires_days not between 1 and 30 then
    raise exception 'Enter a valid helper role and email address.';
  end if;
  if p_role='treasurer' and (
    exists(select 1 from public.wedding_team_members m where m.wedding_id=p_wedding_id
      and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now()))
    or exists(select 1 from public.wedding_team_invites i where i.wedding_id=p_wedding_id
      and i.role='treasurer' and i.revoked_at is null and i.consumed_at is null and i.expires_at>now())
  ) then raise exception 'Revoke the current Treasurer access or invitation before inviting another Treasurer.'; end if;
  v_grant_expiry:=public.wedding_team_grant_expiry(p_wedding_id,p_grant_expires_at,p_no_expiry);
  if v_grant_expiry<=now() then raise exception 'Helper access expiry must be in the future.'; end if;
  with revoked as (
    update public.wedding_team_invites set revoked_at=now()
    where wedding_id=p_wedding_id and invitee_email=v_email and role=p_role
      and revoked_at is null and consumed_at is null returning id,role
  )
  insert into public.wedding_team_audit(wedding_id,actor_id,action,role,invite_id)
    select p_wedding_id,auth.uid(),'invite_revoked',role,id from revoked;
  insert into public.wedding_team_invites(wedding_id,role,invitee_email,token_hash,created_by,expires_at,grant_expires_at)
    values(p_wedding_id,p_role,v_email,p_token_hash,auth.uid(),now()+make_interval(days=>p_expires_days),v_grant_expiry)
    returning id into v_id;
  insert into public.wedding_team_audit(wedding_id,actor_id,action,role,invite_id,expires_at)
    values(p_wedding_id,auth.uid(),'invite_created',p_role,v_id,v_grant_expiry);
  return v_id;
end $$;

create or replace function public.simple_payout_capture_recipient() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_name text; v_phone text; v_source text:='request_snapshot';
begin
  perform 1 from public.wedding_kyc where wedding_id=new.wedding_id for share;
  if new.partner_slot=1 then
    select k.partner1_legal_name,regexp_replace(coalesce(k.partner1_phone,''),'[^0-9]','','g')
      into v_name,v_phone from public.wedding_kyc k
      where k.wedding_id=new.wedding_id and new.kyc_hash=public.simple_payout_kyc_hash(new.wedding_id)
        and public.kyc_is_complete(new.wedding_id);
  elsif new.partner_slot=2 then
    select k.partner2_legal_name,regexp_replace(coalesce(k.partner2_phone,''),'[^0-9]','','g')
      into v_name,v_phone from public.wedding_kyc k
      where k.wedding_id=new.wedding_id and new.kyc_hash=public.simple_payout_kyc_hash(new.wedding_id)
        and public.kyc_is_complete(new.wedding_id);
  elsif new.partner_slot=3 then
    select p.full_name,p.mpesa_phone into v_name,v_phone
      from public.wedding_treasurer_payout_profiles p
      join public.wedding_team_members m on m.wedding_id=p.wedding_id and m.user_id=p.user_id
        and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())
      where p.wedding_id=new.wedding_id for share of p;
  end if;
  if v_name is null or length(btrim(v_name)) not between 2 and 120
    or v_phone !~ '^(254[17][0-9]{8}|0[17][0-9]{8})$' then
    raise exception 'SIMPLE_PAYOUT: The selected recipient name and M-Pesa phone are unavailable. Do not send.';
  end if;
  insert into public.simple_payout_recipients(payout_id,expected_name,phone,kyc_hash,source)
    values(new.id,btrim(v_name),v_phone,new.kyc_hash,v_source);
  return new;
end $$;

create or replace function public.simple_payout_submit(
  p_key uuid,p_wedding uuid,p_amount bigint,p_partner integer,p_confirmed boolean,
  p_processing_fee bigint,p_policy_revision bigint
) returns uuid language plpgsql security definer set search_path='' as $$
declare prior public.simple_payout_requests; result uuid; phone text; policy public.platform_policies; available bigint;
begin
  perform public.simple_payout_lock(p_wedding);
  if auth.uid() is null or not exists(select 1 from public.weddings where id=p_wedding and client_owner_id=auth.uid()) then
    raise exception 'SIMPLE_PAYOUT: Wedding owner access required.';
  end if;
  if p_confirmed is distinct from true or p_key is null or p_partner not in (1,2,3) or p_partner is null then
    raise exception 'SIMPLE_PAYOUT: Confirm the amount, selected recipient and consent.';
  end if;
  select * into prior from public.simple_payout_requests where request_key=p_key;
  if found then
    if (prior.wedding_id,prior.requested_by,prior.amount_minor,prior.partner_slot) is distinct from
      (p_wedding,auth.uid(),p_amount,p_partner)
      or (p_processing_fee is null and p_policy_revision is null and coalesce(prior.processing_fee_minor,0)<>0)
      or ((p_processing_fee is not null or p_policy_revision is not null) and
        (p_processing_fee,p_policy_revision) is distinct from (prior.processing_fee_minor,prior.policy_revision)) then
      raise exception 'SIMPLE_PAYOUT: Request retry changed. Refresh history.';
    end if;
    return prior.id;
  end if;
  select * into strict policy from public.platform_policies where id=true for share;
  if (p_processing_fee is null and (p_policy_revision is not null or policy.withdrawal_processing_fee_minor<>0))
    or (p_processing_fee is not null and (p_processing_fee is distinct from policy.withdrawal_processing_fee_minor
      or p_policy_revision is distinct from policy.withdrawal_policy_revision)) then
    raise exception 'SIMPLE_PAYOUT: Withdrawal quote changed. Refresh and explicitly reconfirm amount, processing fee and total debit.';
  end if;
  if exists(select 1 from public.simple_payout_deficits where wedding_id=p_wedding) then
    raise exception 'SIMPLE_PAYOUT: A recorded adjustment deficit requires review. Existing claims remain held; do not create or resend a payout.';
  end if;
  if not public.kyc_is_complete(p_wedding) then raise exception 'PAYOUT_KYC_REQUIRED: Complete both partners identity details and consent first.'; end if;
  if p_partner=1 then
    select partner1_phone into phone from public.wedding_kyc where wedding_id=p_wedding for share;
  elsif p_partner=2 then
    select partner2_phone into phone from public.wedding_kyc where wedding_id=p_wedding for share;
  else
    select p.mpesa_phone into phone from public.wedding_treasurer_payout_profiles p
      join public.wedding_team_members m on m.wedding_id=p.wedding_id and m.user_id=p.user_id
        and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())
      where p.wedding_id=p_wedding for share of p;
  end if;
  if not exists(select 1 from public.weddings where id=p_wedding and currency='KES')
    or regexp_replace(coalesce(phone,''),'[^0-9]','','g') !~ '^(254[17][0-9]{8}|0[17][0-9]{8})$' then
    raise exception 'SIMPLE_PAYOUT: Choose a saved Kenyan M-Pesa recipient. Ask the Treasurer to accept the invite and save their number first.';
  end if;
  available:=public.simple_payout_available(p_wedding);
  if p_amount is null or p_amount<=0 or p_amount>9007199254740991 or p_amount>policy.max_payout_minor then
    raise exception 'SIMPLE_PAYOUT: Enter a positive amount within the configured maximum payout.';
  end if;
  if p_amount::numeric+policy.withdrawal_processing_fee_minor>available
    or p_amount::numeric+policy.withdrawal_processing_fee_minor>9007199254740991 then
    raise exception 'SIMPLE_PAYOUT: Amount plus processing fee exceeds available wedding balance.';
  end if;
  if p_amount<policy.min_payout_minor and p_amount::numeric+policy.withdrawal_processing_fee_minor<>available then
    raise exception 'SIMPLE_PAYOUT: Below-minimum payouts must drain the full remaining balance including the processing fee.';
  end if;
  insert into public.simple_payout_requests(request_key,wedding_id,requested_by,amount_minor,currency,partner_slot,kyc_hash,
    processing_fee_minor,minimum_payout_minor,maximum_payout_minor,policy_revision,minimum_exception)
    values(p_key,p_wedding,auth.uid(),p_amount,'KES',p_partner,public.simple_payout_kyc_hash(p_wedding),
      policy.withdrawal_processing_fee_minor,policy.min_payout_minor,policy.max_payout_minor,policy.withdrawal_policy_revision,p_amount<policy.min_payout_minor)
    returning id into result;
  insert into public.simple_payout_events(payout_id,action_key,state,actor_id) values(result,p_key,'requested',auth.uid());
  return result;
end $$;

create or replace function public.simple_payout_submit(
  p_key uuid,p_wedding uuid,p_amount bigint,p_partner integer,p_confirmed boolean,
  p_processing_fee bigint,p_policy_revision bigint,p_recipient_hash text
) returns uuid language plpgsql security definer set search_path='' set row_security=off as $$
declare prior public.simple_payout_requests; snap jsonb; expected_hash text;
begin
  perform public.simple_payout_lock(p_wedding);
  if auth.uid() is null or not exists(select 1 from public.weddings where id=p_wedding and client_owner_id=auth.uid()) then
    raise exception 'SIMPLE_PAYOUT: Wedding owner access required.';
  end if;
  select * into prior from public.simple_payout_requests where request_key=p_key;
  if prior.id is not null then
    select public.simple_payout_recipient(prior.id) into snap;
    expected_hash:=case when prior.partner_slot=3 then
      encode(extensions.digest(jsonb_build_object('name',snap->>'expected_name','phone',snap->>'phone')::text,'sha256'),'hex')
      else prior.kyc_hash end;
  elsif p_partner=3 then
    select encode(extensions.digest(jsonb_build_object('name',p.full_name,'phone',p.mpesa_phone)::text,'sha256'),'hex')
      into expected_hash from public.wedding_treasurer_payout_profiles p
      join public.wedding_team_members m on m.wedding_id=p.wedding_id and m.user_id=p.user_id
        and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())
      where p.wedding_id=p_wedding;
  else
    expected_hash:=public.simple_payout_kyc_hash(p_wedding);
  end if;
  if p_recipient_hash is null or p_recipient_hash is distinct from expected_hash then
    raise exception 'SIMPLE_PAYOUT: Recipient changed. Refresh and explicitly reconfirm the expected name and phone.';
  end if;
  return public.simple_payout_submit(p_key,p_wedding,p_amount,p_partner,p_confirmed,p_processing_fee,p_policy_revision);
end $$;

create or replace function public.simple_payout_status(p_wedding uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null or not exists(select 1 from public.weddings where id=p_wedding
    and (client_owner_id=auth.uid() or public.current_platform_role() in ('owner','superadmin'))) then
    raise exception 'SIMPLE_PAYOUT: Wedding access required.';
  end if;
  select jsonb_build_object('currency',w.currency,'available_minor',public.simple_payout_available(w.id),
    'deficit_minor',greatest(-public.simple_payout_balance_raw(w.id),0),
    'deficit_recorded',exists(select 1 from public.simple_payout_deficits where wedding_id=w.id),
    'kyc_complete',public.kyc_is_complete(w.id),'supported',w.currency='KES',
    'recipient_hash',public.simple_payout_kyc_hash(w.id),
    'recipients',jsonb_build_array(
      jsonb_build_object('slot',1,'expected_name',k.partner1_legal_name,'phone',regexp_replace(coalesce(k.partner1_phone,''),'[^0-9]','','g'),
        'label','Partner 1','recipient_hash',public.simple_payout_kyc_hash(w.id)),
      jsonb_build_object('slot',2,'expected_name',k.partner2_legal_name,'phone',regexp_replace(coalesce(k.partner2_phone,''),'[^0-9]','','g'),
        'label','Partner 2','recipient_hash',public.simple_payout_kyc_hash(w.id)))
      || coalesce((select jsonb_build_array(jsonb_build_object('slot',3,'expected_name',p.full_name,'phone',p.mpesa_phone,
        'label','Treasurer','recipient_hash',encode(extensions.digest(jsonb_build_object('name',p.full_name,'phone',p.mpesa_phone)::text,'sha256'),'hex')))
        from public.wedding_treasurer_payout_profiles p join public.wedding_team_members m on m.wedding_id=p.wedding_id
          and m.user_id=p.user_id and m.role='treasurer' and m.revoked_at is null
          and (m.expires_at is null or m.expires_at>now()) where p.wedding_id=w.id),'[]'::jsonb),
    'requests',coalesce((select jsonb_agg(to_jsonb(x) order by requested_at desc) from (
      select r.id,public.simple_payout_recipient(r.id) recipient,
        exists(select 1 from public.simple_payout_events where payout_id=r.id and state='hold' and reason='outcome_uncertain') recipient_outcome_held,
        r.processing_fee_minor,r.minimum_payout_minor,r.maximum_payout_minor,r.minimum_exception,r.policy_revision,r.amount_minor,r.currency,
        r.partner_slot,r.requested_at,public.simple_payout_state(r.id) status,
        (case when r.partner_slot=3 then
          not exists(select 1 from public.simple_payout_recipients sr
            join public.wedding_treasurer_payout_profiles tp on tp.wedding_id=r.wedding_id
            where sr.payout_id=r.id and tp.full_name=sr.expected_name and tp.mpesa_phone=sr.phone)
          else r.kyc_hash is distinct from public.simple_payout_kyc_hash(r.wedding_id) end) recipient_changed,
        c.fee_minor,c.sender_id,c.owner_solo,c.claimed_at,x.transaction_reference,
        (select reason from public.simple_payout_events where payout_id=r.id order by id desc limit 1) reason,
        (select jsonb_agg(jsonb_build_object('state',state,'reason',reason,'actor_id',actor_id,'system_event',system_event,'at',created_at) order by id)
          from public.simple_payout_events where payout_id=r.id) history
      from public.simple_payout_requests r left join public.simple_payout_claims c on c.payout_id=r.id
        left join public.simple_payout_receipts x on x.payout_id=r.id where r.wedding_id=w.id order by requested_at desc limit 100
    ) x),'[]'::jsonb)) into result
    from public.weddings w left join public.wedding_kyc k on k.wedding_id=w.id where w.id=p_wedding;
  return result||public.simple_payout_balance_details(p_wedding);
end $$;

language plpgsql security definer set search_path='' as $$
begin
  return new;
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('get_wedding_treasurer_payout_profile','save_wedding_treasurer_payout_profile')
  loop execute format('revoke all on function %s from public, anon, authenticated, service_role',f.signature); end loop;
end $$;
grant execute on function public.get_wedding_treasurer_payout_profile(uuid) to authenticated;
grant execute on function public.save_wedding_treasurer_payout_profile(uuid,text,text,boolean) to authenticated;
 then
    raise exception 'Enter your full name and a valid Kenyan M-Pesa number.';
  end if;
  v_phone:=regexp_replace(coalesce(p_mpesa_phone,''),'[^0-9]','','g');
  if v_phone ~ '^0[17][0-9]{8}$' then v_phone:='254'||substr(v_phone,2); end if;
  if length(v_name) not between 2 and 120 or v_phone !~ '^254[17][0-9]{8}$' then
    raise exception 'Enter your full name and a valid Kenyan M-Pesa number.';
  end if;
  perform public.simple_payout_lock(p_wedding_id);
  if exists(select 1 from public.simple_payout_requests r where r.wedding_id=p_wedding_id
    and r.partner_slot=3 and public.simple_payout_state(r.id) not in ('paid','cancelled')) then
    raise exception 'Treasurer details cannot change while a payout request is active. Resolve or cancel it first.';
  end if;
  insert into public.wedding_treasurer_payout_profiles(wedding_id,user_id,full_name,mpesa_phone,updated_at)
    values(p_wedding_id,auth.uid(),v_name,v_phone,clock_timestamp())
    on conflict(wedding_id) do update set user_id=excluded.user_id,full_name=excluded.full_name,
      mpesa_phone=excluded.mpesa_phone,updated_at=clock_timestamp();
  return jsonb_build_object('full_name',v_name,'mpesa_phone',v_phone);
end $$;

create or replace function public.create_wedding_team_invite(
  p_wedding_id uuid,p_role text,p_invitee_email text,p_token_hash text,
  p_expires_days integer default 7,p_grant_expires_at timestamptz default null,p_no_expiry boolean default false
) returns uuid language plpgsql security definer set search_path='' set row_security=off as $$
declare v_id uuid; v_email text:=lower(trim(coalesce(p_invitee_email,''))); v_grant_expiry timestamptz;
begin
  if auth.uid() is null or not exists(select 1 from public.weddings w
    where w.id=p_wedding_id and w.client_owner_id=auth.uid()) then
    raise exception 'Only the couple can manage this wedding team.';
  end if;
  if p_role not in ('checkin','usher','coordinator','rsvp_support','dj','site_manager','treasurer')
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email)>254
     or p_token_hash !~ '^[0-9a-f]{64}$' or p_expires_days not between 1 and 30 then
    raise exception 'Enter a valid helper role and email address.';
  end if;
  if p_role='treasurer' and (
    exists(select 1 from public.wedding_team_members m where m.wedding_id=p_wedding_id
      and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now()))
    or exists(select 1 from public.wedding_team_invites i where i.wedding_id=p_wedding_id
      and i.role='treasurer' and i.revoked_at is null and i.consumed_at is null and i.expires_at>now())
  ) then raise exception 'Revoke the current Treasurer access or invitation before inviting another Treasurer.'; end if;
  v_grant_expiry:=public.wedding_team_grant_expiry(p_wedding_id,p_grant_expires_at,p_no_expiry);
  if v_grant_expiry<=now() then raise exception 'Helper access expiry must be in the future.'; end if;
  with revoked as (
    update public.wedding_team_invites set revoked_at=now()
    where wedding_id=p_wedding_id and invitee_email=v_email and role=p_role
      and revoked_at is null and consumed_at is null returning id,role
  )
  insert into public.wedding_team_audit(wedding_id,actor_id,action,role,invite_id)
    select p_wedding_id,auth.uid(),'invite_revoked',role,id from revoked;
  insert into public.wedding_team_invites(wedding_id,role,invitee_email,token_hash,created_by,expires_at,grant_expires_at)
    values(p_wedding_id,p_role,v_email,p_token_hash,auth.uid(),now()+make_interval(days=>p_expires_days),v_grant_expiry)
    returning id into v_id;
  insert into public.wedding_team_audit(wedding_id,actor_id,action,role,invite_id,expires_at)
    values(p_wedding_id,auth.uid(),'invite_created',p_role,v_id,v_grant_expiry);
  return v_id;
end $$;

create or replace function public.simple_payout_capture_recipient() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_name text; v_phone text; v_source text:='request_snapshot';
begin
  perform 1 from public.wedding_kyc where wedding_id=new.wedding_id for share;
  if new.partner_slot=1 then
    select k.partner1_legal_name,regexp_replace(coalesce(k.partner1_phone,''),'[^0-9]','','g')
      into v_name,v_phone from public.wedding_kyc k
      where k.wedding_id=new.wedding_id and new.kyc_hash=public.simple_payout_kyc_hash(new.wedding_id)
        and public.kyc_is_complete(new.wedding_id);
  elsif new.partner_slot=2 then
    select k.partner2_legal_name,regexp_replace(coalesce(k.partner2_phone,''),'[^0-9]','','g')
      into v_name,v_phone from public.wedding_kyc k
      where k.wedding_id=new.wedding_id and new.kyc_hash=public.simple_payout_kyc_hash(new.wedding_id)
        and public.kyc_is_complete(new.wedding_id);
  elsif new.partner_slot=3 then
    select p.full_name,p.mpesa_phone into v_name,v_phone
      from public.wedding_treasurer_payout_profiles p
      join public.wedding_team_members m on m.wedding_id=p.wedding_id and m.user_id=p.user_id
        and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())
      where p.wedding_id=new.wedding_id for share of p;
  end if;
  if v_name is null or length(btrim(v_name)) not between 2 and 120
    or v_phone !~ '^(254[17][0-9]{8}|0[17][0-9]{8})$' then
    raise exception 'SIMPLE_PAYOUT: The selected recipient name and M-Pesa phone are unavailable. Do not send.';
  end if;
  insert into public.simple_payout_recipients(payout_id,expected_name,phone,kyc_hash,source)
    values(new.id,btrim(v_name),v_phone,new.kyc_hash,v_source);
  return new;
end $$;

create or replace function public.simple_payout_submit(
  p_key uuid,p_wedding uuid,p_amount bigint,p_partner integer,p_confirmed boolean,
  p_processing_fee bigint,p_policy_revision bigint
) returns uuid language plpgsql security definer set search_path='' as $$
declare prior public.simple_payout_requests; result uuid; phone text; policy public.platform_policies; available bigint;
begin
  perform public.simple_payout_lock(p_wedding);
  if auth.uid() is null or not exists(select 1 from public.weddings where id=p_wedding and client_owner_id=auth.uid()) then
    raise exception 'SIMPLE_PAYOUT: Wedding owner access required.';
  end if;
  if p_confirmed is distinct from true or p_key is null or p_partner not in (1,2,3) or p_partner is null then
    raise exception 'SIMPLE_PAYOUT: Confirm the amount, selected recipient and consent.';
  end if;
  select * into prior from public.simple_payout_requests where request_key=p_key;
  if found then
    if (prior.wedding_id,prior.requested_by,prior.amount_minor,prior.partner_slot) is distinct from
      (p_wedding,auth.uid(),p_amount,p_partner)
      or (p_processing_fee is null and p_policy_revision is null and coalesce(prior.processing_fee_minor,0)<>0)
      or ((p_processing_fee is not null or p_policy_revision is not null) and
        (p_processing_fee,p_policy_revision) is distinct from (prior.processing_fee_minor,prior.policy_revision)) then
      raise exception 'SIMPLE_PAYOUT: Request retry changed. Refresh history.';
    end if;
    return prior.id;
  end if;
  select * into strict policy from public.platform_policies where id=true for share;
  if (p_processing_fee is null and (p_policy_revision is not null or policy.withdrawal_processing_fee_minor<>0))
    or (p_processing_fee is not null and (p_processing_fee is distinct from policy.withdrawal_processing_fee_minor
      or p_policy_revision is distinct from policy.withdrawal_policy_revision)) then
    raise exception 'SIMPLE_PAYOUT: Withdrawal quote changed. Refresh and explicitly reconfirm amount, processing fee and total debit.';
  end if;
  if exists(select 1 from public.simple_payout_deficits where wedding_id=p_wedding) then
    raise exception 'SIMPLE_PAYOUT: A recorded adjustment deficit requires review. Existing claims remain held; do not create or resend a payout.';
  end if;
  if not public.kyc_is_complete(p_wedding) then raise exception 'PAYOUT_KYC_REQUIRED: Complete both partners identity details and consent first.'; end if;
  if p_partner=1 then
    select partner1_phone into phone from public.wedding_kyc where wedding_id=p_wedding for share;
  elsif p_partner=2 then
    select partner2_phone into phone from public.wedding_kyc where wedding_id=p_wedding for share;
  else
    select p.mpesa_phone into phone from public.wedding_treasurer_payout_profiles p
      join public.wedding_team_members m on m.wedding_id=p.wedding_id and m.user_id=p.user_id
        and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())
      where p.wedding_id=p_wedding for share of p;
  end if;
  if not exists(select 1 from public.weddings where id=p_wedding and currency='KES')
    or regexp_replace(coalesce(phone,''),'[^0-9]','','g') !~ '^(254[17][0-9]{8}|0[17][0-9]{8})$' then
    raise exception 'SIMPLE_PAYOUT: Choose a saved Kenyan M-Pesa recipient. Ask the Treasurer to accept the invite and save their number first.';
  end if;
  available:=public.simple_payout_available(p_wedding);
  if p_amount is null or p_amount<=0 or p_amount>9007199254740991 or p_amount>policy.max_payout_minor then
    raise exception 'SIMPLE_PAYOUT: Enter a positive amount within the configured maximum payout.';
  end if;
  if p_amount::numeric+policy.withdrawal_processing_fee_minor>available
    or p_amount::numeric+policy.withdrawal_processing_fee_minor>9007199254740991 then
    raise exception 'SIMPLE_PAYOUT: Amount plus processing fee exceeds available wedding balance.';
  end if;
  if p_amount<policy.min_payout_minor and p_amount::numeric+policy.withdrawal_processing_fee_minor<>available then
    raise exception 'SIMPLE_PAYOUT: Below-minimum payouts must drain the full remaining balance including the processing fee.';
  end if;
  insert into public.simple_payout_requests(request_key,wedding_id,requested_by,amount_minor,currency,partner_slot,kyc_hash,
    processing_fee_minor,minimum_payout_minor,maximum_payout_minor,policy_revision,minimum_exception)
    values(p_key,p_wedding,auth.uid(),p_amount,'KES',p_partner,public.simple_payout_kyc_hash(p_wedding),
      policy.withdrawal_processing_fee_minor,policy.min_payout_minor,policy.max_payout_minor,policy.withdrawal_policy_revision,p_amount<policy.min_payout_minor)
    returning id into result;
  insert into public.simple_payout_events(payout_id,action_key,state,actor_id) values(result,p_key,'requested',auth.uid());
  return result;
end $$;

create or replace function public.simple_payout_submit(
  p_key uuid,p_wedding uuid,p_amount bigint,p_partner integer,p_confirmed boolean,
  p_processing_fee bigint,p_policy_revision bigint,p_recipient_hash text
) returns uuid language plpgsql security definer set search_path='' set row_security=off as $$
declare prior public.simple_payout_requests; snap jsonb; expected_hash text;
begin
  perform public.simple_payout_lock(p_wedding);
  if auth.uid() is null or not exists(select 1 from public.weddings where id=p_wedding and client_owner_id=auth.uid()) then
    raise exception 'SIMPLE_PAYOUT: Wedding owner access required.';
  end if;
  select * into prior from public.simple_payout_requests where request_key=p_key;
  if prior.id is not null then
    select public.simple_payout_recipient(prior.id) into snap;
    expected_hash:=case when prior.partner_slot=3 then
      encode(extensions.digest(jsonb_build_object('name',snap->>'expected_name','phone',snap->>'phone')::text,'sha256'),'hex')
      else prior.kyc_hash end;
  elsif p_partner=3 then
    select encode(extensions.digest(jsonb_build_object('name',p.full_name,'phone',p.mpesa_phone)::text,'sha256'),'hex')
      into expected_hash from public.wedding_treasurer_payout_profiles p
      join public.wedding_team_members m on m.wedding_id=p.wedding_id and m.user_id=p.user_id
        and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())
      where p.wedding_id=p_wedding;
  else
    expected_hash:=public.simple_payout_kyc_hash(p_wedding);
  end if;
  if p_recipient_hash is null or p_recipient_hash is distinct from expected_hash then
    raise exception 'SIMPLE_PAYOUT: Recipient changed. Refresh and explicitly reconfirm the expected name and phone.';
  end if;
  return public.simple_payout_submit(p_key,p_wedding,p_amount,p_partner,p_confirmed,p_processing_fee,p_policy_revision);
end $$;

create or replace function public.simple_payout_status(p_wedding uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null or not exists(select 1 from public.weddings where id=p_wedding
    and (client_owner_id=auth.uid() or public.current_platform_role() in ('owner','superadmin'))) then
    raise exception 'SIMPLE_PAYOUT: Wedding access required.';
  end if;
  select jsonb_build_object('currency',w.currency,'available_minor',public.simple_payout_available(w.id),
    'deficit_minor',greatest(-public.simple_payout_balance_raw(w.id),0),
    'deficit_recorded',exists(select 1 from public.simple_payout_deficits where wedding_id=w.id),
    'kyc_complete',public.kyc_is_complete(w.id),'supported',w.currency='KES',
    'recipient_hash',public.simple_payout_kyc_hash(w.id),
    'recipients',jsonb_build_array(
      jsonb_build_object('slot',1,'expected_name',k.partner1_legal_name,'phone',regexp_replace(coalesce(k.partner1_phone,''),'[^0-9]','','g'),
        'label','Partner 1','recipient_hash',public.simple_payout_kyc_hash(w.id)),
      jsonb_build_object('slot',2,'expected_name',k.partner2_legal_name,'phone',regexp_replace(coalesce(k.partner2_phone,''),'[^0-9]','','g'),
        'label','Partner 2','recipient_hash',public.simple_payout_kyc_hash(w.id)))
      || coalesce((select jsonb_build_array(jsonb_build_object('slot',3,'expected_name',p.full_name,'phone',p.mpesa_phone,
        'label','Treasurer','recipient_hash',encode(extensions.digest(jsonb_build_object('name',p.full_name,'phone',p.mpesa_phone)::text,'sha256'),'hex')))
        from public.wedding_treasurer_payout_profiles p join public.wedding_team_members m on m.wedding_id=p.wedding_id
          and m.user_id=p.user_id and m.role='treasurer' and m.revoked_at is null
          and (m.expires_at is null or m.expires_at>now()) where p.wedding_id=w.id),'[]'::jsonb),
    'requests',coalesce((select jsonb_agg(to_jsonb(x) order by requested_at desc) from (
      select r.id,public.simple_payout_recipient(r.id) recipient,
        exists(select 1 from public.simple_payout_events where payout_id=r.id and state='hold' and reason='outcome_uncertain') recipient_outcome_held,
        r.processing_fee_minor,r.minimum_payout_minor,r.maximum_payout_minor,r.minimum_exception,r.policy_revision,r.amount_minor,r.currency,
        r.partner_slot,r.requested_at,public.simple_payout_state(r.id) status,
        r.kyc_hash is distinct from public.simple_payout_kyc_hash(r.wedding_id) recipient_changed,
        c.fee_minor,c.sender_id,c.owner_solo,c.claimed_at,x.transaction_reference,
        (select reason from public.simple_payout_events where payout_id=r.id order by id desc limit 1) reason,
        (select jsonb_agg(jsonb_build_object('state',state,'reason',reason,'actor_id',actor_id,'system_event',system_event,'at',created_at) order by id)
          from public.simple_payout_events where payout_id=r.id) history
      from public.simple_payout_requests r left join public.simple_payout_claims c on c.payout_id=r.id
        left join public.simple_payout_receipts x on x.payout_id=r.id where r.wedding_id=w.id order by requested_at desc limit 100
    ) x),'[]'::jsonb)) into result
    from public.weddings w left join public.wedding_kyc k on k.wedding_id=w.id where w.id=p_wedding;
  return result||public.simple_payout_balance_details(p_wedding);
end $$;

language plpgsql security definer set search_path='' as $$
begin
  return new;
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('get_wedding_treasurer_payout_profile','save_wedding_treasurer_payout_profile')
  loop execute format('revoke all on function %s from public, anon, authenticated, service_role',f.signature); end loop;
end $$;
grant execute on function public.get_wedding_treasurer_payout_profile(uuid) to authenticated;
grant execute on function public.save_wedding_treasurer_payout_profile(uuid,text,text,boolean) to authenticated;
