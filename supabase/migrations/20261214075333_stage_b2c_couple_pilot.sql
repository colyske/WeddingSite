-- Single-contribution enqueue stage. Neither this function nor its worker calls Daraja.
create table payout_setup_private.couple_pilot_requests (
  contribution_id uuid primary key references public.contributions(id),
  payout_id uuid not null unique references public.manual_payout_requests(id),
  partner_slot integer not null check(partner_slot in (1,2)),
  recipient_revision text not null check(recipient_revision ~ '^[a-f0-9]{64}$')
);
alter table payout_setup_private.couple_pilot_requests enable row level security;
revoke all on payout_setup_private.couple_pilot_requests from public, anon, authenticated, service_role;

create function public.stage_b2c_couple_pilot(p_wedding uuid,p_contribution uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  w public.weddings; c public.contributions; p public.b2c_policy;
  saved payout_setup_private.wedding_destinations;
  alloc public.manual_payout_settlements;
  recipient_id uuid; prior_id uuid; created_id uuid; amount bigint; phone text;
begin
  perform public.b2c_require_service();
  perform pg_advisory_xact_lock(71110001);
  select * into w from public.weddings where id=p_wedding and currency='KES'
    and published_at is not null and archived_at is null;
  if not found then return jsonb_build_object('state','wedding_not_eligible'); end if;
  select * into c from public.contributions where id=p_contribution and wedding_id=w.id;
  if not found or c.currency is distinct from 'KES' or c.provider_name is distinct from 'daraja'
    or c.payment_environment is distinct from 'live' or c.payment_status is distinct from 'paid'
    or c.verified_provider_payment is not true or c.settlement_route is distinct from 'platform_wallet' then
    return jsonb_build_object('state','collection_not_confirmed');
  end if;
  if c.provider_fee_pending is distinct from false or c.provider_fee_minor is null
     or coalesce(c.funds_available_at,now())>now() then
    return jsonb_build_object('state','collection_not_released');
  end if;
  select * into alloc from public.manual_payout_settlements where contribution_id=c.id;
  if not found then return jsonb_build_object('state','settlement_pending'); end if;
  perform public.manual_payout_lock(alloc.custody_id,w.id);
  select * into w from public.weddings where id=p_wedding and currency='KES'
    and published_at is not null and archived_at is null;
  if not found then return jsonb_build_object('state','wedding_not_eligible'); end if;
  select * into c from public.contributions where id=p_contribution and wedding_id=w.id
    and currency='KES' and provider_name='daraja' and payment_environment='live' and payment_status='paid'
    and verified_provider_payment and settlement_route='platform_wallet' and not provider_fee_pending
    and provider_fee_minor is not null and (funds_available_at is null or funds_available_at<=now());
  if not found then return jsonb_build_object('state','collection_not_released'); end if;
  select * into p from public.b2c_policy where singleton for share;
  if p.enabled is not true or p.require_four_eyes is distinct from false or p.payout_fee_minor is null
     or p.per_payout_minor is null or p.daily_minor is null then
    return jsonb_build_object('state','automatic_policy_off');
  end if;
  select payout_id into prior_id from payout_setup_private.couple_pilot_requests where contribution_id=c.id;
  if found then return jsonb_build_object('state','already_staged','payoutId',prior_id); end if;
  -- Never repurpose a wedding with a different reservation/payment history as this one-bid pilot.
  if (select count(*) from public.contributions x where x.wedding_id=w.id and x.payment_status='paid')<>1
     or exists(select 1 from public.simple_payout_requests s where s.wedding_id=w.id)
     or exists(select 1 from public.manual_payout_requests r where r.wedding_id=w.id) then
    return jsonb_build_object('state','outside_single_contribution_pilot');
  end if;
  select * into saved from payout_setup_private.wedding_destinations
    where wedding_id=w.id and owner_id=w.client_owner_id for share;
  if not found or saved.recipient_revision is distinct from public.simple_payout_kyc_hash(w.id) then
    return jsonb_build_object('state','destination_not_current');
  end if;
  select regexp_replace(case saved.partner_slot when 1 then k.partner1_phone else k.partner2_phone end,'[^0-9]','','g')
    into phone from public.wedding_kyc k where k.wedding_id=w.id;
  if phone ~ '^0[17][0-9]{8}$' then phone:='254'||substr(phone,2); end if;
  select r.id into recipient_id from public.manual_payout_recipients r
    join public.b2c_reviewed_destinations rd on rd.recipient_id=r.id and rd.msisdn=phone
    where r.wedding_id=w.id and r.id=any(p.recipient_ids) and r.currency='KES'
      and r.provider='daraja' and r.kyc_snapshot_hash=saved.recipient_revision
    order by r.revision desc limit 1;
  if recipient_id is null then return jsonb_build_object('state','recipient_verification_pending'); end if;
  if c.provider_fee_minor<0 or alloc.settled_minor is distinct from c.net_paid_minor-c.provider_fee_minor then
    return jsonb_build_object('state','settlement_mismatch');
  end if;
  amount:=greatest(0,least(alloc.settled_minor-p.payout_fee_minor,p.per_payout_minor-p.payout_fee_minor,p.daily_minor-p.payout_fee_minor))/100*100;
  if amount<100 then return jsonb_build_object('state','below_rail_minimum'); end if;
  perform public.b2c_policy_require(alloc.custody_id,recipient_id,amount,p.payout_fee_minor);
  perform public.manual_payout_check_amount(w.id,'KES',amount);
  perform public.manual_payout_eligible(w.id,alloc.custody_id,recipient_id,'KES',amount+p.payout_fee_minor);
  insert into public.manual_payout_requests(request_key,wedding_id,custody_id,recipient_revision,amount_minor,fee_minor,currency,requested_by)
    values(extensions.gen_random_uuid(),w.id,alloc.custody_id,recipient_id,amount,p.payout_fee_minor,'KES',w.client_owner_id)
    returning id into created_id;
  insert into public.manual_payout_events(payout_id,state,actor_id) values(created_id,'requested',p.updated_by);
  insert into public.b2c_request_intents(payout_id) values(created_id);
  insert into payout_setup_private.couple_pilot_requests values(c.id,created_id,saved.partner_slot,saved.recipient_revision);
  perform public.b2c_audit(w.id,created_id::text,'staged_automatically_from_confirmed_destination',p.updated_by);
  return jsonb_build_object('state','staged','payoutId',created_id,'amountMinor',amount,'transferSent',false);
end;
$$;
revoke all on function public.stage_b2c_couple_pilot(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.stage_b2c_couple_pilot(uuid,uuid) to service_role;

-- Validate the recorded consent again in the same transaction as the claim.
create function payout_setup_private.guard_staged_couple_destination() returns trigger
language plpgsql security definer set search_path='' as $$
declare staged payout_setup_private.couple_pilot_requests;
begin
  select * into staged from payout_setup_private.couple_pilot_requests where payout_id=new.payout_id;
  if found and not exists(
    select 1 from payout_setup_private.wedding_destinations d
    join public.manual_payout_requests r on r.wedding_id=d.wedding_id and r.id=new.payout_id
    join public.weddings w on w.id=r.wedding_id and w.client_owner_id=d.owner_id
    where d.partner_slot=staged.partner_slot and d.recipient_revision=staged.recipient_revision
      and d.recipient_revision=public.simple_payout_kyc_hash(w.id)
    for share of d
  ) then
    raise exception 'B2C: The couple changed the confirmed payout destination.';
  end if;
  return new;
end;
$$;
revoke all on function payout_setup_private.guard_staged_couple_destination() from public, anon, authenticated, service_role;
create trigger b2c_guard_staged_couple_destination before insert on public.b2c_dispatches
  for each row execute function payout_setup_private.guard_staged_couple_destination();
