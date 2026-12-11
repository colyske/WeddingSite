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
