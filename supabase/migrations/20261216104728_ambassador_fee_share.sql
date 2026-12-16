-- Brand Ambassador earnings are a share of the platform fee on new contributions.
alter table public.referral_policy add column ambassador_share_basis_points integer not null default 3000
  check (ambassador_share_basis_points between 0 and 10000);
alter table public.referral_contribution_policy add column ambassador_share_basis_points integer
  check (ambassador_share_basis_points between 0 and 10000);
-- Null on existing snapshots retains the original percentage of gross.
alter table public.referral_policy drop constraint referral_policy_check;
alter table public.referral_policy add constraint referral_policy_share_enabled_check
  check (not enabled or (ambassador_share_basis_points>0 and first_effective_at is not null));
update public.referral_policy set revision=extensions.gen_random_uuid(),updated_by=null,updated_at=clock_timestamp() where singleton;

create function public.referral_earning_minor(p_basis bigint,p_gross bigint,p_fee bigint,p_legacy_rate integer,p_share integer)
returns bigint language sql immutable set search_path='' as $$
  select case when p_share is null then floor(greatest(coalesce(p_basis,0),0)::numeric*coalesce(p_legacy_rate,0)/10000)::bigint
    when coalesce(p_gross,0)<=0 then 0
    else floor(greatest(0::numeric,least(coalesce(p_basis,0),p_gross)) * greatest(coalesce(p_fee,0),0)::numeric
      * p_share / (p_gross::numeric*10000))::bigint end
$$;
revoke all on function public.referral_earning_minor(bigint,bigint,bigint,integer,integer) from public,anon,authenticated,service_role;

create or replace function public.referral_snapshot_contribution() returns trigger
language plpgsql security definer set search_path='' set row_security=off as $$
declare a public.referral_attributions; p public.referral_policy; share integer:=0;
begin
  select * into a from public.referral_attributions where wedding_id=new.wedding_id;
  if not found then return new; end if;
  select * into p from public.referral_policy where singleton for share;
  if a.eligible and p.enabled and exists(select 1 from public.referral_accounts where user_id=a.referrer_id and opted_in) then
    share:=p.ambassador_share_basis_points;
  end if;
  insert into public.referral_contribution_policy(contribution_id,wedding_id,policy_revision,rate_basis_points,currency,ambassador_share_basis_points)
    values(new.id,new.wedding_id,p.revision,0,new.currency,share);
  return new;
end $$;

create function public.referral_owner_share_policy(p_enabled boolean,p_share_basis_points integer,p_revision uuid,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path='' set row_security=off as $$
declare p public.referral_policy; next_p public.referral_policy;
begin
  perform public.require_staff('owner');
  if p_confirmed is distinct from true or p_enabled is null or p_share_basis_points is null
    or p_share_basis_points not between 0 and 10000 or (p_enabled and p_share_basis_points=0) then
    raise exception 'Confirm a valid ambassador share.'; end if;
  select * into p from public.referral_policy where singleton for update;
  if p_revision is distinct from p.revision then raise exception 'REFERRAL_CONFLICT: Referral policy changed; reload.'; end if;
  update public.referral_policy set enabled=p_enabled,ambassador_share_basis_points=p_share_basis_points,
    first_effective_at=case when p_enabled then coalesce(first_effective_at,clock_timestamp()) else first_effective_at end,
    revision=extensions.gen_random_uuid(),updated_by=auth.uid(),updated_at=clock_timestamp()
    where singleton returning * into next_p;
  insert into public.referral_policy_history(actor_id,old_values,new_values) values(auth.uid(),to_jsonb(p),to_jsonb(next_p));
  return to_jsonb(next_p);
end $$;
revoke all on function public.referral_owner_share_policy(boolean,integer,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.referral_owner_share_policy(boolean,integer,uuid,boolean) to authenticated;
revoke execute on function public.referral_owner_policy(boolean,integer,uuid,boolean) from authenticated;

CREATE OR REPLACE FUNCTION public.referral_reconcile_estimate(p_contribution_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
declare c public.contributions; s public.referral_contribution_policy; b public.referral_balances;
  refunds numeric:=0; disputes numeric:=0; basis bigint:=0; target bigint:=0;
  reasons text[]:=array['platform_settlement_unverified','platform_cost_inventory_incomplete',
    'platform_commitment_inventory_unverified','payouts_not_supported'];
  source text; adjustments jsonb; journal jsonb; events jsonb; v_excluded boolean;
begin
  select * into s from public.referral_contribution_policy where contribution_id=p_contribution_id for update;
  if not found then return; end if;
  select * into c from public.contributions where id=p_contribution_id;
  select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]'::jsonb) into adjustments
    from public.payment_adjustments a where contribution_id=c.id;
  select coalesce(jsonb_agg(to_jsonb(l) order by l.id),'[]'::jsonb) into journal
    from public.financial_adjustment_ledger l where contribution_id=c.id;
  select coalesce(jsonb_agg(to_jsonb(e) order by e.id),'[]'::jsonb) into events
    from public.provider_adjustment_events e where contribution_id=c.id;
  v_excluded:=exists(select 1 from public.referral_eligibility_events where wedding_id=s.wedding_id);
  if coalesce(s.ambassador_share_basis_points,s.rate_basis_points)=0 then reasons:=array_append(reasons,'policy_or_consent_off_at_admission'); end if;
  if v_excluded then reasons:=array_append(reasons,'provable_self_account_link'); end if;
  if c.provider_fee_pending or c.provider_fee_minor is null then
    reasons:=array_append(reasons,'provider_cost_unknown'); end if;
  if c.currency is distinct from s.currency then reasons:=array_append(reasons,'currency_mismatch'); end if;
  if exists(select 1 from public.payment_adjustments where contribution_id=c.id
    and (currency<>s.currency or status in ('pending','open','review'))) then
    reasons:=array_append(reasons,'adjustment_review_or_hold'); end if;
  -- A reviewed, provider-confirmed refund still removes principal before its
  -- couple allocation is resolved. Never count its event and journal twice.
  select coalesce(sum(a.amount_minor),0) into refunds from public.payment_adjustments a
    where a.contribution_id=c.id and a.currency=s.currency and a.adjustment_kind='refund'
      and (a.status='processed' or (a.status='review' and exists(
        select 1 from public.provider_adjustment_events e where e.contribution_id=c.id
          and e.provider=a.provider and e.provider_adjustment_id=a.provider_adjustment_id
          and e.provider_state='refund_processed' and e.outcome in ('held','applied'))));
  select coalesce(sum(-l.couple_net_delta_minor::numeric),0) into disputes
    from public.financial_adjustment_ledger l where l.contribution_id=c.id
      and l.currency=s.currency and l.entry_type in ('dispute_debit','dispute_reversal');
  if refunds+disputes>c.paid_amount_minor or disputes<0 then
    reasons:=array_append(reasons,'overlapping_or_invalid_adjustments');
  elsif c.verified_provider_payment and c.payment_environment='live'
    and c.payment_status in ('paid','refunded') and c.paid_amount_minor>0
    and c.platform_fee_minor>0 and c.currency=s.currency and not v_excluded then
    if c.payment_status='refunded' and refunds=0 then
      reasons:=array_append(reasons,'refund_evidence_missing');
    else
      basis:=greatest(0::numeric,c.paid_amount_minor::numeric-refunds-disputes)::bigint;
      target:=public.referral_earning_minor(basis,c.paid_amount_minor,c.platform_fee_minor,s.rate_basis_points,s.ambassador_share_basis_points);
    end if;
  else
    reasons:=array_append(reasons,'not_eligible_verified_live_payment');
  end if;
  source:=encode(extensions.digest((jsonb_build_object(
    'amount',c.paid_amount_minor,'fee',c.platform_fee_minor,'provider_fee',c.provider_fee_minor,
    'provider_pending',c.provider_fee_pending,'status',c.payment_status,'verified',c.verified_provider_payment,
    'environment',c.payment_environment,'currency',c.currency,'adjustments',adjustments,'journal',journal,'events',events,
    'excluded',v_excluded,'rate',s.rate_basis_points) || case when s.ambassador_share_basis_points is null then '{}'::jsonb else jsonb_build_object('ambassador_share',s.ambassador_share_basis_points) end)::text,'sha256'),'hex');
  select * into b from public.referral_balances where contribution_id=c.id;
  if found and b.source_digest=source then return; end if;
  insert into public.referral_estimate_ledger(contribution_id,wedding_id,currency,revision,
    policy_revision,estimate_delta_minor,basis_minor,hold_reasons,source_digest)
    values(c.id,s.wedding_id,s.currency,coalesce(b.revision,0)+1,s.policy_revision,
      target-coalesce(b.held_estimate_minor,0),basis,reasons,source);
  insert into public.referral_balances(contribution_id,wedding_id,currency,revision,
    basis_minor,held_estimate_minor,hold_reasons,source_digest)
    values(c.id,s.wedding_id,s.currency,coalesce(b.revision,0)+1,basis,target,reasons,source)
    on conflict(contribution_id) do update set revision=excluded.revision,basis_minor=excluded.basis_minor,
      held_estimate_minor=excluded.held_estimate_minor,hold_reasons=excluded.hold_reasons,
      source_digest=excluded.source_digest,updated_at=clock_timestamp();
end $function$
;

create or replace function public.referral_public_rate() returns jsonb language sql stable security definer
set search_path='' set row_security=off as $$
  select jsonb_build_object('enabled',p.enabled and p.first_effective_at is not null and p.first_effective_at<=statement_timestamp(),
    'ambassador_share_basis_points',case when p.enabled and p.first_effective_at is not null and p.first_effective_at<=statement_timestamp()
      then p.ambassador_share_basis_points else null end,
    'rate_basis_points',null, 'platform_fee_basis_points',f.contribution_fee_basis_points,
    'platform_fixed_fee_minor',f.contribution_fixed_fee_minor::text,'platform_fixed_fee_currency',f.contribution_fixed_fee_currency)
  from public.referral_policy p cross join public.platform_policies f where p.singleton and f.id
$$;

CREATE OR REPLACE FUNCTION public.referral_disclosure()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
declare i public.referral_intents; p public.referral_policy; f public.platform_policies;
begin
  if auth.uid() is null then raise exception 'Referral authentication required.'; end if;
  select * into i from public.referral_intents where creator_id=auth.uid() and state='pending';
  select * into p from public.referral_policy where singleton;
  select * into f from public.platform_policies where id;
  return jsonb_build_object('intent_id',i.id,'revision',p.revision,'terms_version',p.terms_version,
    'enabled',p.enabled,'rate_basis_points',p.rate_basis_points,'ambassador_share_basis_points',p.ambassador_share_basis_points,
    'platform_fee_basis_points',f.contribution_fee_basis_points,
    'platform_fixed_fee_minor',f.contribution_fixed_fee_minor::text,
    'platform_fixed_fee_currency',f.contribution_fixed_fee_currency,
    'payable_minor','0','status','held');
end $function$
;

-- All balance views and transfer preparation use the reconciled contribution amount.
create or replace function public.facilitator_commission_earned(p_user uuid,p_currency text) returns numeric
language sql stable security definer set search_path='' as $$
  select coalesce(sum(b.held_estimate_minor),0) from public.referral_attributions a
  join public.referral_balances b on b.wedding_id=a.wedding_id
  join public.referral_contribution_policy cp on cp.contribution_id=b.contribution_id and cp.currency=b.currency
  where a.referrer_id=p_user and b.currency=p_currency;
$$;

CREATE OR REPLACE FUNCTION public.facilitator_manual_payout_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
begin
  if auth.uid() is null then raise exception 'Referral authentication required.'; end if;
  return jsonb_build_object(
    'balances',coalesce((select jsonb_agg(jsonb_build_object(
      'currency',x.currency,'earned_minor',x.earned_minor::text,'paid_minor',x.paid_minor::text,
      'reserved_minor',x.reserved_minor::text,'available_minor',greatest(x.earned_minor-x.paid_minor-x.reserved_minor,0)::text)
      order by x.currency) from (
        select b.currency::text currency,sum(b.held_estimate_minor::numeric)::bigint earned_minor,
          coalesce((select sum(r.amount_minor) from public.facilitator_payout_requests r
            where r.facilitator_id=auth.uid() and r.currency=b.currency and public.facilitator_payout_state(r.id)='paid'),0)::bigint paid_minor,
          coalesce((select sum(r.amount_minor) from public.facilitator_payout_requests r
            where r.facilitator_id=auth.uid() and r.currency=b.currency and public.facilitator_payout_state(r.id) in ('requested','processing','hold')),0)::bigint reserved_minor
        from public.referral_attributions a join public.referral_balances b on b.wedding_id=a.wedding_id
        join public.referral_contribution_policy cp on cp.contribution_id=b.contribution_id and cp.currency=b.currency
        where a.referrer_id=auth.uid() group by b.currency
      ) x),'[]'::jsonb),
    'payouts',coalesce((select jsonb_agg(jsonb_build_object('amount_minor',r.amount_minor::text,'currency',r.currency,
      'requested_at',r.requested_at,'status',public.facilitator_payout_state(r.id),
      'transaction_reference',(select e.transaction_reference from public.facilitator_payout_events e where e.payout_id=r.id and e.state='paid' order by e.id desc limit 1))
      order by r.requested_at desc) from public.facilitator_payout_requests r where r.facilitator_id=auth.uid()),'[]'::jsonb)
  );
end; $function$
;

CREATE OR REPLACE FUNCTION public.facilitator_manual_payout_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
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
          select b.currency::text currency,sum(b.held_estimate_minor::numeric)::numeric earned_minor,
            coalesce((select sum(r.amount_minor) from public.facilitator_payout_requests r
              where r.facilitator_id=a.user_id and r.currency=b.currency and public.facilitator_payout_state(r.id)='paid'),0)::numeric paid_minor,
            coalesce((select sum(r.amount_minor) from public.facilitator_payout_requests r
              where r.facilitator_id=a.user_id and r.currency=b.currency and public.facilitator_payout_state(r.id) in ('requested','processing','hold')),0)::numeric reserved_minor
          from public.referral_attributions at join public.referral_balances b on b.wedding_id=at.wedding_id
          join public.referral_contribution_policy cp on cp.contribution_id=b.contribution_id and cp.currency=b.currency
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
end; $function$
;

CREATE OR REPLACE FUNCTION public.admin_user_facilitator_metrics(p_user_ids uuid[])
 RETURNS TABLE(user_id uuid, facilitator_status text, referred_wedding_count bigint, facilitator_earnings jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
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
    select a.referrer_id,b.currency::text currency,
      sum(b.held_estimate_minor::numeric)::numeric earned_minor
    from attributed a join public.referral_balances b on b.wedding_id=a.wedding_id
    join public.referral_contribution_policy cp on cp.contribution_id=b.contribution_id and cp.currency=b.currency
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
end; $function$
;

CREATE OR REPLACE FUNCTION public.b2c_pilot_observation(p_wedding_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  w public.weddings;
  p public.b2c_policy;
  evidence jsonb;
  facilitator_ready boolean;
  couple_ready boolean;
  claims_exist boolean;
begin
  perform public.b2c_require_service();
  select * into w from public.weddings where id=p_wedding_id;
  if not found then return null; end if;
  select * into p from public.b2c_policy where singleton;
  select jsonb_build_object(
    'count',count(*),
    'grossMinor',coalesce(sum(c.paid_amount_minor),0)::text,
    'coupleNetMinor',coalesce(sum(c.net_paid_minor),0)::text,
    'facilitatorEarnedMinor',coalesce(sum(coalesce(b.held_estimate_minor,0)),0)::text,
    'feePendingCount',count(*) filter(where c.provider_fee_pending or c.provider_fee_minor is null),
    'approvedSettlementCount',count(*) filter(where exists (
      select 1 from public.manual_payout_settlements s
      join public.b2c_custody_bindings cb on cb.custody_id=s.custody_id
      where s.contribution_id=c.id and s.custody_id=any(p.custody_ids)
        and cb.shortcode=p.shortcode and cb.funding_evidence=p.funding_reference
    )))
    into evidence
    from public.contributions c
    left join public.referral_balances b on b.contribution_id=c.id
    left join public.referral_contribution_policy cp on cp.contribution_id=c.id
    where c.wedding_id=w.id and c.currency=w.currency and c.provider_name='daraja'
      and c.payment_environment='live' and c.payment_status='paid'
      and c.verified_provider_payment and c.settlement_route='platform_wallet';
  select exists (
    select 1 from public.manual_payout_recipients r
    join public.b2c_reviewed_destinations v on v.recipient_id=r.id
    join public.b2c_destinations d on d.recipient_id=r.id and d.msisdn=v.msisdn
    where r.wedding_id=w.id and r.id=any(p.recipient_ids) and r.provider='daraja' and r.currency='KES'
      and not exists (select 1 from public.manual_payout_recipients n
        where n.wedding_id=r.wedding_id and n.provider=r.provider and n.currency=r.currency and n.revision>r.revision)
  ) into couple_ready;
  select exists (
    select 1 from public.referral_attributions r
    join public.referral_accounts a on a.user_id=r.referrer_id and a.opted_in
    join public.facilitator_recipient_name_checks c on c.facilitator_id=a.user_id
      and c.recipient_revision=a.payout_recipient_revision and c.name_matches
    where r.wedding_id=w.id and r.eligible
      and not exists(select 1 from public.referral_eligibility_events ex where ex.wedding_id=w.id)
  ) into facilitator_ready;
  select exists (
    select 1 from public.manual_payout_requests r
    join public.manual_payout_claims c on c.payout_id=r.id where r.wedding_id=w.id
  ) into claims_exist;
  return jsonb_build_object('currency',w.currency,'published',w.published_at is not null and w.archived_at is null,
    'paymentEvidence',evidence,'policyEnabled',coalesce(p.enabled,false),
    'autoApprovalConfigured',not coalesce(p.require_four_eyes,true),
    'limitsConfigured',p.per_payout_minor is not null and p.daily_minor is not null and p.payout_fee_minor is not null,
    'fundingConfigured',p.contract_reference is not null and p.funding_reference is not null and cardinality(p.custody_ids)>0,
    'coupleRecipientEvidence',couple_ready,'facilitatorNameEvidence',facilitator_ready,'coupleHasPriorClaim',claims_exist);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.b2c_one_bid_pilot_prepare(p_contribution uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
declare
  c public.contributions; w public.weddings; saved payout_setup_private.wedding_destinations;
  k public.wedding_kyc; a public.referral_accounts; attr public.referral_attributions;
  b public.referral_balances; cp public.referral_contribution_policy;
  couple_minor bigint:=0; couple_fee bigint:=0; couple_carry bigint:=0;
  facilitator_earned numeric:=0; facilitator_committed numeric:=0; facilitator_gross bigint:=0;
  facilitator_minor bigint:=0; facilitator_fee bigint:=0; facilitator_carry bigint:=0;
  couple_id uuid; facilitator_transfer_id uuid; couple_payout_id uuid; facilitator_payout_id uuid;
  couple_key uuid:=extensions.gen_random_uuid(); facilitator_key uuid:=extensions.gen_random_uuid();
  recipient_hash text; available bigint; couple_already_staged boolean:=false; facilitator_already_staged boolean:=false;
begin
  perform public.b2c_require_service();
  perform pg_advisory_xact_lock(71110001);
  select * into c from public.contributions where id=p_contribution for share;
  select * into w from public.weddings where id=c.wedding_id and currency='KES'
    and published_at is not null and archived_at is null for share;
  if not found or c.currency<>'KES' or c.provider_name<>'daraja' or c.payment_environment<>'live'
    or c.payment_status<>'paid' or c.verified_provider_payment is not true
    or c.settlement_route<>'platform_wallet' or c.provider_fee_pending or c.provider_fee_minor is null
    or c.provider_fee_minor<0 or (c.funds_available_at is not null and c.funds_available_at>clock_timestamp()) then
    return jsonb_build_object('state','collection_not_reconciled');
  end if;
  select exists(select 1 from public.b2c_one_bid_pilot_transfers where contribution_id=c.id and lane='couple'),
         exists(select 1 from public.b2c_one_bid_pilot_transfers where contribution_id=c.id and lane='facilitator')
    into couple_already_staged,facilitator_already_staged;
  if couple_already_staged and facilitator_already_staged then
    return jsonb_build_object('state','already_staged');
  end if;
  if exists(select 1 from public.b2c_one_bid_pilot_transfers where contribution_id=c.id
    and state in ('ready','claimed','accepted','callback_pending','uncertain','held')) then
    return jsonb_build_object('state','already_staged');
  end if;
  if exists(select 1 from public.b2c_one_bid_pilot_transfers where wedding_id=w.id
    and state in ('ready','claimed','accepted','callback_pending','uncertain','held')) then
    return jsonb_build_object('state','transfer_already_in_flight');
  end if;
  if exists(select 1 from public.simple_payout_deficits where wedding_id=w.id)
    or exists(select 1 from public.simple_payout_incidents where provider='daraja')
    or exists(select 1 from public.manual_payout_account_holds h join public.manual_payout_custody custody on custody.id=h.custody_id
      where custody.provider='daraja') then
    return jsonb_build_object('state','account_or_ledger_hold');
  end if;
  select * into saved from payout_setup_private.wedding_destinations
    where wedding_id=w.id and owner_id=w.client_owner_id for share;
  select * into k from public.wedding_kyc where wedding_id=w.id for share;
  if not couple_already_staged and found
    and saved.recipient_revision is not distinct from public.simple_payout_kyc_hash(w.id)
    and saved.partner_slot in (1,2) and public.kyc_is_complete(w.id) then
    available:=public.b2c_daraja_available(w.id);
    select amount_minor,fee_minor into couple_minor,couple_fee from public.b2c_max_transfer_minor(available);
    if couple_minor is not null and couple_minor>=1000 then
      couple_carry:=greatest(available-couple_minor-couple_fee,0);
    else couple_minor:=0; couple_fee:=0; end if;
  else couple_minor:=0; couple_fee:=0; couple_carry:=0; end if;

  select * into attr from public.referral_attributions where wedding_id=w.id and eligible;
  if found then
    select * into a from public.referral_accounts where user_id=attr.referrer_id and opted_in
      and length(btrim(coalesce(facilitator_full_name,''))) between 2 and 120
      and regexp_replace(coalesce(mpesa_number,''),'[^0-9]','','g') ~ '^(254[17][0-9]{8}|0[17][0-9]{8})$' for share;
    if found then
      select * into b from public.referral_balances where contribution_id=c.id and wedding_id=w.id and currency='KES';
      select * into cp from public.referral_contribution_policy where contribution_id=c.id and wedding_id=w.id and currency='KES';
      facilitator_earned:=public.facilitator_commission_earned(a.user_id,'KES');
      select coalesce(sum(r.amount_minor) filter(where public.facilitator_payout_state(r.id)='paid'),0)
           + coalesce(sum(r.amount_minor) filter(where public.facilitator_payout_state(r.id) in ('requested','processing','hold')),0)
           + coalesce((select sum(t.provider_fee_minor) from public.b2c_one_bid_pilot_transfers t
             where t.recipient_user_id=a.user_id and t.lane='facilitator'
               and t.state in ('confirmed','ready','claimed','accepted','callback_pending','uncertain','held')),0)
        into facilitator_committed from public.facilitator_payout_requests r
        where r.facilitator_id=a.user_id and r.currency='KES';
      facilitator_gross:=greatest(floor(facilitator_earned-facilitator_committed)::bigint,0);
      select amount_minor,fee_minor into facilitator_minor,facilitator_fee
        from public.b2c_max_transfer_minor(facilitator_gross);
      if facilitator_minor is not null and facilitator_minor>=1000 then
        facilitator_carry:=greatest(facilitator_gross-facilitator_minor-facilitator_fee,0);
      else facilitator_minor:=0; facilitator_fee:=0; end if;
    end if;
  end if;
  if couple_minor=0 and facilitator_minor=0 then
    return jsonb_build_object('state','below_transfer_minimum_or_recipient_needed');
  end if;

  if couple_minor>0 then
    insert into public.simple_payout_requests(request_key,wedding_id,requested_by,amount_minor,currency,partner_slot,kyc_hash)
      values(couple_key,w.id,w.client_owner_id,couple_minor,'KES',saved.partner_slot,saved.recipient_revision)
      returning id into couple_payout_id;
    insert into public.simple_payout_events(payout_id,action_key,state,actor_id,system_event)
      values(couple_payout_id,couple_key,'requested',null,true);
    insert into public.simple_payout_claims(payout_id,claim_key,sender_id,reviewer_id,owner_solo,fee_minor,provider,claimed_at)
      values(couple_payout_id,couple_key,w.client_owner_id,w.client_owner_id,true,couple_fee,'daraja',clock_timestamp());
    insert into public.simple_payout_events(payout_id,action_key,state,actor_id,system_event)
      values(couple_payout_id,extensions.gen_random_uuid(),'processing',null,true);
    insert into public.b2c_one_bid_pilot_transfers(contribution_id,wedding_id,lane,recipient_user_id,
      recipient_revision,amount_minor,provider_fee_minor,carry_minor,couple_payout_id)
      values(c.id,w.id,'couple',w.client_owner_id,saved.recipient_revision,couple_minor,couple_fee,couple_carry,couple_payout_id)
      returning id into couple_id;
  end if;

  if facilitator_minor>0 and not facilitator_already_staged then
    recipient_hash:=encode(extensions.digest(jsonb_build_object('name',a.facilitator_full_name,'phone',a.mpesa_number)::text,'sha256'),'hex');
    insert into public.facilitator_payout_requests(request_key,facilitator_id,amount_minor,currency,
      recipient_name,mpesa_number,recipient_hash,requested_by)
      values(facilitator_key,a.user_id,facilitator_minor,'KES',a.facilitator_full_name,a.mpesa_number,recipient_hash,a.user_id)
      returning id into facilitator_payout_id;
    insert into public.facilitator_payout_events(payout_id,action_key,state,actor_id)
      values(facilitator_payout_id,facilitator_key,'requested',a.user_id);
    insert into public.facilitator_payout_events(payout_id,action_key,state,actor_id,system_event)
      values(facilitator_payout_id,extensions.gen_random_uuid(),'processing',null,true);
    insert into public.b2c_one_bid_pilot_transfers(contribution_id,wedding_id,lane,recipient_user_id,
      recipient_revision,amount_minor,provider_fee_minor,carry_minor,facilitator_payout_id)
      values(c.id,w.id,'facilitator',a.user_id,a.payout_recipient_revision::text,facilitator_minor,facilitator_fee,facilitator_carry,facilitator_payout_id)
      returning id into facilitator_transfer_id;
  end if;
  return jsonb_build_object('state','ready','transfers',coalesce((select jsonb_agg(jsonb_build_object(
    'id',t.id,'lane',t.lane,'amountMinor',t.amount_minor,'feeMinor',t.provider_fee_minor,'carryMinor',t.carry_minor)
    order by case t.lane when 'couple' then 1 else 2 end)
    from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id),'[]'::jsonb));
end;
$function$
;


create or replace function public.referral_my_summary() returns jsonb
language plpgsql stable security definer set search_path='' set row_security=off as $$
declare legacy jsonb; preview jsonb;
begin
  legacy:=public.referral_my_summary_legacy();
  with referred as (
    select a.wedding_id,w.currency,a.eligible,
      (exists(select 1 from public.referral_eligibility_events e where e.wedding_id=a.wedding_id)
       or w.client_owner_id is not distinct from a.referrer_id
       or exists(select 1 from public.wedding_memberships m where m.wedding_id=a.wedding_id
         and m.user_id=a.referrer_id and m.role='client')) as excluded
    from public.referral_attributions a join public.weddings w on w.id=a.wedding_id where a.referrer_id=auth.uid()
  ), totals as (
    select b.wedding_id,sum(b.basis_minor) basis,sum(b.held_estimate_minor) earnings
    from public.referral_balances b group by b.wedding_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('reference',r.wedding_id,'currency',r.currency,
    'eligible',r.eligible,'excluded_by_account_link',r.excluded,'basis_minor',
    (case when r.excluded or not r.eligible then 0 else coalesce(t.basis,0) end)::text,
    'estimate_minor',(case when r.excluded or not r.eligible then 0 else coalesce(t.earnings,0) end)::text)
    order by r.wedding_id),'[]'::jsonb) into preview from referred r left join totals t on t.wedding_id=r.wedding_id;
  return legacy||jsonb_build_object('couple_basis_estimates',preview);
end $$;
