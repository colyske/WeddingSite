-- Fix the pilot preparation alias collision discovered during rolled-back production validation.
create or replace function public.b2c_one_bid_pilot_prepare(p_contribution uuid) returns jsonb
language plpgsql security definer set search_path='' set row_security=off as $$
declare
  c public.contributions; w public.weddings; saved payout_setup_private.wedding_destinations;
  k public.wedding_kyc; a public.referral_accounts; attr public.referral_attributions;
  b public.referral_balances; cp public.referral_contribution_policy;
  couple_minor bigint; couple_carry bigint; facilitator_earned numeric; facilitator_committed numeric;
  facilitator_minor bigint; facilitator_carry bigint; couple_id uuid; facilitator_transfer_id uuid;
  couple_payout_id uuid; facilitator_payout_id uuid; couple_key uuid:=extensions.gen_random_uuid();
  facilitator_key uuid:=extensions.gen_random_uuid(); recipient_hash text;
begin
  perform public.b2c_require_service();
  perform pg_advisory_xact_lock(71110001);
  if p_contribution is distinct from 'd650bb8e-2d11-401d-beb3-dc682f726f2f'::uuid then
    return jsonb_build_object('state','pilot_scope_mismatch');
  end if;
  select * into c from public.contributions where id=p_contribution for share;
  select * into w from public.weddings where id=c.wedding_id and currency='KES'
    and published_at is not null and archived_at is null for share;
  if not found or c.currency<>'KES' or c.provider_name<>'daraja' or c.payment_environment<>'live'
    or c.payment_status<>'paid' or c.verified_provider_payment is not true
    or c.settlement_route<>'platform_wallet' or c.provider_fee_pending or c.provider_fee_minor is null
    or c.provider_fee_minor<0 or (c.funds_available_at is not null and c.funds_available_at>now()) then
    return jsonb_build_object('state','collection_not_reconciled');
  end if;
  if exists(select 1 from public.b2c_one_bid_pilot_transfers where contribution_id=c.id) then
    if (select count(*) from public.b2c_one_bid_pilot_transfers where contribution_id=c.id)=2 then
      return jsonb_build_object('state','ready','transfers',(select jsonb_agg(jsonb_build_object(
        'id',id,'lane',lane,'amountMinor',amount_minor,'carryMinor',carry_minor,'state',state)
        order by case lane when 'couple' then 1 else 2 end)
        from public.b2c_one_bid_pilot_transfers where contribution_id=c.id));
    end if;
    return jsonb_build_object('state','pilot_ledger_inconsistent');
  end if;
  if (select count(*) from public.contributions x where x.wedding_id=w.id and x.payment_status='paid')<>1
    or exists(select 1 from public.simple_payout_requests r where r.wedding_id=w.id)
    or exists(select 1 from public.manual_payout_requests r where r.wedding_id=w.id)
    or exists(select 1 from public.simple_payout_deficits d where d.wedding_id=w.id)
    or exists(select 1 from public.simple_payout_incidents i where i.provider='daraja')
    or exists(select 1 from public.manual_payout_account_holds h join public.manual_payout_custody custody on custody.id=h.custody_id
      where custody.provider='daraja') then
    return jsonb_build_object('state','outside_single_bid_pilot');
  end if;
  select * into saved from payout_setup_private.wedding_destinations
    where wedding_id=w.id and owner_id=w.client_owner_id for share;
  select * into k from public.wedding_kyc where wedding_id=w.id for share;
  if not found or saved.recipient_revision is distinct from public.simple_payout_kyc_hash(w.id)
    or saved.partner_slot not in (1,2) then
    return jsonb_build_object('state','couple_destination_not_current');
  end if;
  couple_minor:=floor(least(c.net_paid_minor-c.provider_fee_minor,
    public.simple_payout_available(w.id))::numeric/100)*100;
  couple_carry:=greatest(c.net_paid_minor-c.provider_fee_minor-couple_minor,0);
  if couple_minor<100 then return jsonb_build_object('state','couple_below_transfer_minimum'); end if;
  if public.safaricom_b2c_business_fee_minor(couple_minor) is null then
    return jsonb_build_object('state','couple_fee_band_needs_tariff');
  end if;
  select * into strict attr from public.referral_attributions where wedding_id=w.id and eligible;
  select * into strict a from public.referral_accounts where user_id=attr.referrer_id and opted_in
    and length(btrim(coalesce(facilitator_full_name,''))) between 2 and 120
    and regexp_replace(coalesce(mpesa_number,''),'[^0-9]','','g') ~ '^(254[17][0-9]{8}|0[17][0-9]{8})$' for share;
  select * into strict b from public.referral_balances where contribution_id=c.id and wedding_id=w.id and currency='KES';
  select * into strict cp from public.referral_contribution_policy where contribution_id=c.id and wedding_id=w.id and currency='KES';
  facilitator_earned:=public.facilitator_commission_earned(a.user_id,'KES');
  select coalesce(sum(r.amount_minor) filter(where public.facilitator_payout_state(r.id)='paid'),0)
       + coalesce(sum(r.amount_minor) filter(where public.facilitator_payout_state(r.id) in ('requested','processing','hold')),0)
    into facilitator_committed from public.facilitator_payout_requests r
    where r.facilitator_id=a.user_id and r.currency='KES';
  facilitator_minor:=floor(least(floor(b.basis_minor::numeric*cp.rate_basis_points/10000),
    greatest(facilitator_earned-facilitator_committed,0))::numeric/100)*100;
  facilitator_carry:=greatest(floor(b.basis_minor::numeric*cp.rate_basis_points/10000)::bigint-facilitator_minor,0);
  if facilitator_minor<100 then return jsonb_build_object('state','facilitator_below_transfer_minimum'); end if;
  if public.safaricom_b2c_business_fee_minor(facilitator_minor) is null then
    return jsonb_build_object('state','facilitator_fee_band_needs_tariff');
  end if;

  -- Create the ordinary payout ledger reservations before any Daraja call. The
  -- service-only system events distinguish this automatic dispatch from a
  -- user or staff action while existing balance functions reserve each amount.
  insert into public.simple_payout_requests(request_key,wedding_id,requested_by,amount_minor,currency,partner_slot,kyc_hash)
    values(couple_key,w.id,w.client_owner_id,couple_minor,'KES',saved.partner_slot,saved.recipient_revision)
    returning id into couple_payout_id;
  insert into public.simple_payout_events(payout_id,action_key,state,actor_id,system_event)
    values(couple_payout_id,couple_key,'requested',null,true);
  insert into public.simple_payout_claims(payout_id,claim_key,sender_id,reviewer_id,owner_solo,fee_minor,provider,claimed_at)
    values(couple_payout_id,couple_key,w.client_owner_id,w.client_owner_id,true,0,'daraja',clock_timestamp());
  insert into public.simple_payout_events(payout_id,action_key,state,actor_id,system_event)
    values(couple_payout_id,extensions.gen_random_uuid(),'processing',null,true);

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
    recipient_revision,amount_minor,provider_fee_minor,carry_minor,couple_payout_id)
  values(c.id,w.id,'couple',w.client_owner_id,saved.recipient_revision,couple_minor,0,couple_carry,couple_payout_id)
  on conflict(contribution_id,lane) do nothing returning id into couple_id;
  if couple_id is null then
    select id into couple_id from public.b2c_one_bid_pilot_transfers where contribution_id=c.id and lane='couple';
  end if;
  insert into public.b2c_one_bid_pilot_transfers(contribution_id,wedding_id,lane,recipient_user_id,
    recipient_revision,amount_minor,provider_fee_minor,carry_minor,facilitator_payout_id)
  values(c.id,w.id,'facilitator',a.user_id,a.payout_recipient_revision::text,facilitator_minor,0,facilitator_carry,facilitator_payout_id)
  on conflict(contribution_id,lane) do nothing returning id into facilitator_transfer_id;
  if facilitator_transfer_id is null then
    select id into facilitator_transfer_id from public.b2c_one_bid_pilot_transfers where contribution_id=c.id and lane='facilitator';
  end if;
  return jsonb_build_object('state','ready','transfers',jsonb_build_array(
    jsonb_build_object('id',couple_id,'lane','couple','amountMinor',couple_minor,'carryMinor',couple_carry),
    jsonb_build_object('id',facilitator_transfer_id,'lane','facilitator','amountMinor',facilitator_minor,'carryMinor',facilitator_carry)));
exception when no_data_found then
  return jsonb_build_object('state','facilitator_attribution_or_recipient_missing');
end;
$$;

