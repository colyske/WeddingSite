CREATE OR REPLACE FUNCTION public.safaricom_b2c_business_fee_minor(p_amount_minor bigint)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN p_amount_minor BETWEEN 100 AND 10000 THEN 0
    WHEN p_amount_minor BETWEEN 10001 AND 150000 THEN 500
    WHEN p_amount_minor BETWEEN 150001 AND 500000 THEN 900
    WHEN p_amount_minor BETWEEN 500001 AND 2000000 THEN 1100
    WHEN p_amount_minor BETWEEN 2000001 AND 25000000 THEN 1300
    ELSE NULL END
$function$;

CREATE OR REPLACE FUNCTION public.b2c_max_transfer_minor(p_available bigint)
 RETURNS TABLE(amount_minor bigint, fee_minor bigint)
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare candidate bigint; fee bigint;
begin
  if p_available is null or p_available<100 then return; end if;
  candidate:=least((p_available/100)*100,25000000);
  while candidate>=100 loop
    fee:=public.safaricom_b2c_business_fee_minor(candidate);
    if fee is not null and candidate+fee<=p_available then
      amount_minor:=candidate; fee_minor:=fee; return next; return;
    end if;
    candidate:=candidate-100;
  end loop;
  return;
end $function$;

CREATE OR REPLACE FUNCTION public.b2c_auto_candidates()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
begin
  perform public.b2c_require_service();
  return coalesce((select jsonb_agg(x.id order by x.created_at,x.id) from (
    select distinct c.id,c.created_at from public.contributions c
    join public.weddings w on w.id=c.wedding_id
    where w.currency='KES' and w.published_at is not null and w.archived_at is null
      and c.currency='KES' and c.provider_name='daraja' and c.payment_environment='live'
      and c.settlement_route='platform_wallet' and c.payment_status='paid'
      and c.verified_provider_payment
      and (c.provider_fee_pending or c.provider_fee_minor is null or c.provider_fee_minor>=0)
      and (c.funds_available_at is null or c.funds_available_at<=clock_timestamp())
      and (not exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id)
        or exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id and t.state='ready'))
      and not exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.wedding_id=w.id
        and t.state in ('claimed','accepted','callback_pending','uncertain','held'))
      and (exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id and t.state='ready')
        or c.provider_fee_pending or c.provider_fee_minor is null
        or public.b2c_daraja_available(w.id)>=100 or exists(
        select 1 from public.referral_attributions a join public.referral_accounts ra on ra.user_id=a.referrer_id
        where a.wedding_id=w.id and a.eligible and ra.opted_in
          and public.facilitator_commission_earned(ra.user_id,'KES')>=100))
    order by c.created_at,c.id limit 50
  ) x),'[]'::jsonb);
end $function$;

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
    if couple_minor is not null and couple_minor>=100 then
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
      if facilitator_minor is not null and facilitator_minor>=100 then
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
$function$;
