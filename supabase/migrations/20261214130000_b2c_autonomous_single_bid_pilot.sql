-- Bounded automatic M-Pesa payout pilot for the existing Cave & Diani song bid.
-- Uses the live paid contribution, current couple destination, and current facilitator
-- profile/commission. No collection is created and no phone number is stored here.
create function public.safaricom_b2c_business_fee_minor(p_amount_minor bigint) returns bigint
language sql immutable set search_path='' as $$
  -- Safaricom's registered M-Pesa and Airtel/T-Kash B2C tariffs both show no
  -- business fee for KES 1–100. Larger bands depend on payment category/network;
  -- the pilot holds those amounts instead of guessing.
  select case when p_amount_minor between 100 and 10000 then 0 else null end
$$;

create table public.b2c_one_bid_pilot_transfers (
  id uuid primary key default extensions.gen_random_uuid(),
  contribution_id uuid not null references public.contributions(id),
  wedding_id uuid not null references public.weddings(id),
  lane text not null check (lane in ('couple','facilitator')),
  recipient_user_id uuid not null references public.profiles(id),
  recipient_revision text not null,
  amount_minor bigint not null check (amount_minor > 0 and amount_minor % 100 = 0),
  provider_fee_minor bigint not null default 0 check (provider_fee_minor >= 0),
  carry_minor bigint not null default 0 check (carry_minor >= 0 and carry_minor < 100),
  state text not null default 'ready' check (state in ('ready','claimed','accepted','callback_pending','confirmed','rejected','uncertain','held')),
  callback_hash text check (callback_hash is null or callback_hash ~ '^[a-f0-9]{64}$'),
  shortcode text,
  command_id text,
  conversation_id text unique,
  originator_id text unique,
  provider_transaction_id text unique,
  couple_payout_id uuid unique references public.simple_payout_requests(id),
  facilitator_payout_id uuid unique references public.facilitator_payout_requests(id),
  result_code text,
  result_payload_sha256 text,
  claimed_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique (contribution_id,lane),
  check ((conversation_id is null) = (originator_id is null))
);
create table public.b2c_one_bid_pilot_events (
  id bigint generated always as identity primary key,
  transfer_id uuid not null references public.b2c_one_bid_pilot_transfers(id),
  event_key text not null check (event_key ~ '^[a-f0-9]{64}$'),
  kind text not null check (kind in ('accepted','result','timeout','uncertain')),
  evidence jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (transfer_id,event_key)
);
alter table public.facilitator_payout_events alter column actor_id drop not null;
alter table public.facilitator_payout_events add column system_event boolean not null default false;
alter table public.facilitator_payout_events add constraint facilitator_payout_events_actor_source_check
  check ((system_event and actor_id is null) or (not system_event and actor_id is not null));
alter table public.b2c_one_bid_pilot_transfers enable row level security;
alter table public.b2c_one_bid_pilot_events enable row level security;
revoke all on public.b2c_one_bid_pilot_transfers,public.b2c_one_bid_pilot_events from public,anon,authenticated,service_role;

create function public.b2c_one_bid_pilot_prepare(p_contribution uuid) returns jsonb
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

create function public.b2c_one_bid_pilot_claim(p_id uuid,p_hash text,p_shortcode text,p_command text) returns jsonb
language plpgsql security definer set search_path='' set row_security=off as $$
declare t public.b2c_one_bid_pilot_transfers; c public.contributions; w public.weddings;
  saved payout_setup_private.wedding_destinations; k public.wedding_kyc; a public.referral_accounts; phone text;
begin
  perform public.b2c_require_service();
  perform pg_advisory_xact_lock(71110001);
  if p_hash !~ '^[a-f0-9]{64}$' or p_shortcode !~ '^[0-9]{5,7}$'
    or p_command not in ('BusinessPayment','SalaryPayment','PromotionPayment') then
    raise exception 'B2C pilot dispatch binding is invalid.';
  end if;
  select * into strict t from public.b2c_one_bid_pilot_transfers where id=p_id for update;
  if t.state<>'ready' then return jsonb_build_object('claimed',false,'state',t.state); end if;
  select * into strict c from public.contributions where id=t.contribution_id and t.contribution_id='d650bb8e-2d11-401d-beb3-dc682f726f2f';
  select * into strict w from public.weddings where id=t.wedding_id and published_at is not null and archived_at is null;
  if t.lane='couple' then
    select * into strict saved from payout_setup_private.wedding_destinations where wedding_id=w.id and owner_id=w.client_owner_id;
    select * into strict k from public.wedding_kyc where wedding_id=w.id;
    if saved.owner_id is distinct from t.recipient_user_id or saved.recipient_revision is distinct from t.recipient_revision
      or saved.recipient_revision is distinct from public.simple_payout_kyc_hash(w.id) then
      update public.b2c_one_bid_pilot_transfers set state='held' where id=t.id;
      return jsonb_build_object('claimed',false,'state','couple_destination_changed');
    end if;
    phone:=regexp_replace(case saved.partner_slot when 1 then k.partner1_phone else k.partner2_phone end,'[^0-9]','','g');
  else
    select * into strict a from public.referral_accounts where user_id=t.recipient_user_id and opted_in
      and payout_recipient_revision::text=t.recipient_revision for share;
    phone:=regexp_replace(a.mpesa_number,'[^0-9]','','g');
  end if;
  if phone ~ '^0[17][0-9]{8}$' then phone:='254'||substr(phone,2); end if;
  if phone !~ '^254[17][0-9]{8}$' then
    update public.b2c_one_bid_pilot_transfers set state='held' where id=t.id;
    return jsonb_build_object('claimed',false,'state','saved_recipient_invalid');
  end if;
  update public.b2c_one_bid_pilot_transfers set state='claimed',callback_hash=p_hash,shortcode=p_shortcode,
    command_id=p_command,claimed_at=clock_timestamp() where id=t.id returning * into t;
  return jsonb_build_object('claimed',true,'id',t.id,'amount_minor',t.amount_minor,'fee_minor',t.provider_fee_minor,
    'shortcode',p_shortcode,'command_id',p_command,'msisdn',phone);
end;
$$;

create function public.b2c_one_bid_pilot_event(p_id uuid,p_hash text,p_kind text,p_key text,p_evidence jsonb) returns text
language plpgsql security definer set search_path='' set row_security=off as $$
declare t public.b2c_one_bid_pilot_transfers; inserted integer; event public.b2c_one_bid_pilot_events;
  code text; transaction_id text; conversation text; originator text;
begin
  perform public.b2c_require_service();
  perform pg_advisory_xact_lock(71110001);
  select * into strict t from public.b2c_one_bid_pilot_transfers where id=p_id and callback_hash=p_hash for update;
  if p_kind not in ('accepted','result','timeout','uncertain') or p_key !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_evidence)<>'object' then raise exception 'Invalid B2C pilot event.'; end if;
  insert into public.b2c_one_bid_pilot_events(transfer_id,event_key,kind,evidence)
    values(t.id,p_key,p_kind,p_evidence) on conflict do nothing returning * into event;
  get diagnostics inserted=row_count;
  if inserted=0 then return t.state; end if;
  if p_kind='accepted' then
    conversation:=p_evidence->>'conversation_id'; originator:=p_evidence->>'originator_id';
    if coalesce(conversation,'') !~ '^[A-Za-z0-9_-]{1,160}$' or coalesce(originator,'') !~ '^[A-Za-z0-9_-]{1,160}$'
      or (t.conversation_id is not null and (t.conversation_id is distinct from conversation or t.originator_id is distinct from originator)) then
      update public.b2c_one_bid_pilot_transfers set state='held' where id=t.id returning * into t;
    else
      update public.b2c_one_bid_pilot_transfers set conversation_id=conversation,originator_id=originator,
        state='accepted' where id=t.id returning * into t;
      select * into event from public.b2c_one_bid_pilot_events e where e.transfer_id=t.id and e.kind='result'
        and e.evidence->>'conversation_id'=conversation and e.evidence->>'originator_id'=originator order by e.id desc limit 1;
      if found then
        code:=event.evidence->>'result_code'; transaction_id:=event.evidence->>'transaction_id';
        if code='0' and coalesce(transaction_id,'') ~ '^[A-Za-z0-9]{1,120}$' then
          if exists(select 1 from public.simple_payout_receipts where provider='daraja' and transaction_reference=upper(transaction_id))
            or exists(select 1 from public.manual_payout_receipts where provider='daraja' and transaction_reference=upper(transaction_id))
            or exists(select 1 from public.facilitator_payout_events where transaction_reference=upper(transaction_id))
            or exists(select 1 from public.b2c_callback_events where kind='result' and evidence->>'result_code'='0'
              and upper(evidence->>'transaction_id')=upper(transaction_id))
            or exists(select 1 from public.b2c_one_bid_pilot_transfers where provider_transaction_id=upper(transaction_id) and id<>t.id) then
            update public.b2c_one_bid_pilot_transfers set state='held',result_code=code,
              result_payload_sha256=event.evidence->>'payload_sha256' where id=t.id returning * into t;
          else
            update public.b2c_one_bid_pilot_transfers set state='confirmed',result_code=code,
              provider_transaction_id=upper(transaction_id),result_payload_sha256=event.evidence->>'payload_sha256',
              confirmed_at=clock_timestamp() where id=t.id returning * into t;
            if t.lane='couple' then
              insert into public.simple_payout_receipts(payout_id,provider,transaction_reference,reported_by)
                values(t.couple_payout_id,'daraja',upper(transaction_id),t.recipient_user_id);
              insert into public.simple_payout_events(payout_id,action_key,state,actor_id,system_event)
                values(t.couple_payout_id,extensions.gen_random_uuid(),'paid',null,true);
            else
              insert into public.facilitator_payout_events(payout_id,action_key,state,transaction_reference,actor_id,system_event)
                values(t.facilitator_payout_id,extensions.gen_random_uuid(),'paid',upper(transaction_id),null,true);
            end if;
          end if;
        elsif code is not null then
          if code='0' then
            update public.b2c_one_bid_pilot_transfers set state='uncertain',result_code=code,
              result_payload_sha256=event.evidence->>'payload_sha256' where id=t.id returning * into t;
          else
            update public.b2c_one_bid_pilot_transfers set state='rejected',result_code=code,
              result_payload_sha256=event.evidence->>'payload_sha256' where id=t.id returning * into t;
            if t.lane='couple' then
              insert into public.simple_payout_events(payout_id,action_key,state,actor_id,system_event)
                values(t.couple_payout_id,extensions.gen_random_uuid(),'cancelled',null,true);
            else
              insert into public.facilitator_payout_events(payout_id,action_key,state,actor_id,system_event)
                values(t.facilitator_payout_id,extensions.gen_random_uuid(),'cancelled',null,true);
            end if;
          end if;
        end if;
      end if;
    end if;
    return t.state;
  end if;
  if p_kind='result' then
    conversation:=p_evidence->>'conversation_id'; originator:=p_evidence->>'originator_id';
    code:=p_evidence->>'result_code'; transaction_id:=p_evidence->>'transaction_id';
    if t.conversation_id is null then
      update public.b2c_one_bid_pilot_transfers set state='callback_pending',result_payload_sha256=p_evidence->>'payload_sha256'
        where id=t.id returning * into t;
    elsif conversation is distinct from t.conversation_id or originator is distinct from t.originator_id then
      update public.b2c_one_bid_pilot_transfers set state='held' where id=t.id returning * into t;
    elsif code='0' and coalesce(transaction_id,'') ~ '^[A-Za-z0-9]{1,120}$' then
      if exists(select 1 from public.simple_payout_receipts where provider='daraja' and transaction_reference=upper(transaction_id))
        or exists(select 1 from public.manual_payout_receipts where provider='daraja' and transaction_reference=upper(transaction_id))
        or exists(select 1 from public.facilitator_payout_events where transaction_reference=upper(transaction_id))
        or exists(select 1 from public.b2c_callback_events where kind='result' and evidence->>'result_code'='0'
          and upper(evidence->>'transaction_id')=upper(transaction_id))
        or exists(select 1 from public.b2c_one_bid_pilot_transfers where provider_transaction_id=upper(transaction_id) and id<>t.id) then
        update public.b2c_one_bid_pilot_transfers set state='held' where id=t.id returning * into t;
      else
        update public.b2c_one_bid_pilot_transfers set state='confirmed',result_code=code,
          provider_transaction_id=upper(transaction_id),result_payload_sha256=p_evidence->>'payload_sha256',
          confirmed_at=clock_timestamp() where id=t.id returning * into t;
        if t.lane='couple' then
          insert into public.simple_payout_receipts(payout_id,provider,transaction_reference,reported_by)
            values(t.couple_payout_id,'daraja',upper(transaction_id),t.recipient_user_id);
          insert into public.simple_payout_events(payout_id,action_key,state,actor_id,system_event)
            values(t.couple_payout_id,extensions.gen_random_uuid(),'paid',null,true);
        else
          insert into public.facilitator_payout_events(payout_id,action_key,state,transaction_reference,actor_id,system_event)
            values(t.facilitator_payout_id,extensions.gen_random_uuid(),'paid',upper(transaction_id),null,true);
        end if;
      end if;
    elsif code='0' then
      update public.b2c_one_bid_pilot_transfers set state='uncertain',result_code=code,
        result_payload_sha256=p_evidence->>'payload_sha256' where id=t.id returning * into t;
    elsif code is not null then
      update public.b2c_one_bid_pilot_transfers set state='rejected',result_code=code,
        result_payload_sha256=p_evidence->>'payload_sha256' where id=t.id returning * into t;
      if t.lane='couple' then
        insert into public.simple_payout_events(payout_id,action_key,state,actor_id,system_event)
          values(t.couple_payout_id,extensions.gen_random_uuid(),'cancelled',null,true);
      else
        insert into public.facilitator_payout_events(payout_id,action_key,state,actor_id,system_event)
          values(t.facilitator_payout_id,extensions.gen_random_uuid(),'cancelled',null,true);
      end if;
    else
      update public.b2c_one_bid_pilot_transfers set state='uncertain' where id=t.id returning * into t;
    end if;
  elsif p_kind in ('timeout','uncertain') then
    update public.b2c_one_bid_pilot_transfers set state='uncertain' where id=t.id returning * into t;
  end if;
  return t.state;
end;
$$;

create function public.b2c_one_bid_pilot_context(p_id uuid,p_hash text) returns jsonb
language plpgsql stable security definer set search_path='' set row_security=off as $$
begin
  perform public.b2c_require_service();
  return (select jsonb_build_object('id',id,'state',state,'conversation_id',conversation_id,'originator_id',originator_id)
    from public.b2c_one_bid_pilot_transfers where id=p_id and callback_hash=p_hash);
end;
$$;

create function public.b2c_one_bid_pilot_next(p_contribution uuid) returns jsonb
language plpgsql stable security definer set search_path='' set row_security=off as $$
begin
  perform public.b2c_require_service();
  if p_contribution is distinct from 'd650bb8e-2d11-401d-beb3-dc682f726f2f'::uuid then
    return jsonb_build_object('state','pilot_scope_mismatch');
  end if;
  return coalesce((select jsonb_build_object('state',state,'id',id,'lane',lane)
    from public.b2c_one_bid_pilot_transfers t where t.contribution_id=p_contribution and t.state='ready'
      and (t.lane='couple' or exists(select 1 from public.b2c_one_bid_pilot_transfers c
        where c.contribution_id=p_contribution and c.lane='couple' and c.state='confirmed'))
    order by case lane when 'couple' then 1 else 2 end limit 1),
    jsonb_build_object('state',case when exists(select 1 from public.b2c_one_bid_pilot_transfers where contribution_id=p_contribution
      and state in ('claimed','accepted','callback_pending','uncertain','held','rejected')) then 'awaiting_provider_confirmation'
      when (select count(*) from public.b2c_one_bid_pilot_transfers where contribution_id=p_contribution and state='confirmed')=2
        then 'complete' else 'not_staged' end));
end;
$$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('b2c_one_bid_pilot_prepare','b2c_one_bid_pilot_claim',
      'b2c_one_bid_pilot_event','b2c_one_bid_pilot_context','b2c_one_bid_pilot_next') loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  end loop;
end $$;
grant execute on function public.b2c_one_bid_pilot_prepare(uuid) to service_role;
grant execute on function public.b2c_one_bid_pilot_claim(uuid,text,text,text) to service_role;
grant execute on function public.b2c_one_bid_pilot_event(uuid,text,text,text,jsonb) to service_role;
grant execute on function public.b2c_one_bid_pilot_context(uuid,text) to service_role;
grant execute on function public.b2c_one_bid_pilot_next(uuid) to service_role;

