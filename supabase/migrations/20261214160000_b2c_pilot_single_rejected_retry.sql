-- Allow one audited retry of the couple payout after Safaricom definitively
-- rejected the original request with initiator-role code 21. No ambiguous or
-- successful request can be retried, and the facilitator transfer stays gated
-- on provider confirmation of the couple payout.
create table public.b2c_one_bid_pilot_retries (
  contribution_id uuid not null,
  lane text not null check (lane='couple'),
  transfer_id uuid not null unique references public.b2c_one_bid_pilot_transfers(id),
  previous_payout_id uuid not null references public.simple_payout_requests(id),
  replacement_payout_id uuid not null unique references public.simple_payout_requests(id),
  result_code text not null check (result_code='21'),
  created_at timestamptz not null default now(),
  primary key (contribution_id,lane)
);
revoke all on public.b2c_one_bid_pilot_retries from public,anon,authenticated;

create function public.b2c_one_bid_pilot_retry_rejected_couple(p_contribution uuid) returns jsonb
language plpgsql security definer set search_path='' set row_security=off as $$
declare t public.b2c_one_bid_pilot_transfers; c public.contributions; w public.weddings;
  saved payout_setup_private.wedding_destinations; payout_id uuid; request_key uuid:=extensions.gen_random_uuid();
begin
  perform public.b2c_require_service();
  perform pg_advisory_xact_lock(71110001);
  if p_contribution is distinct from 'd650bb8e-2d11-401d-beb3-dc682f726f2f'::uuid then
    return jsonb_build_object('state','pilot_scope_mismatch');
  end if;
  select * into strict t from public.b2c_one_bid_pilot_transfers
    where contribution_id=p_contribution and lane='couple' for update;
  if exists(select 1 from public.b2c_one_bid_pilot_retries where contribution_id=p_contribution and lane='couple') then
    return jsonb_build_object('state','pilot_retry_already_used');
  end if;
  if t.state<>'rejected' or t.result_code<>'21' or t.provider_transaction_id is not null or t.confirmed_at is not null
    or t.conversation_id is null or t.originator_id is null then
    return jsonb_build_object('state','couple_rejection_not_retryable');
  end if;
  if not exists(select 1 from public.b2c_one_bid_pilot_events e where e.transfer_id=t.id and e.kind='result'
    and e.evidence->>'result_code'='21' and e.evidence->>'conversation_id'=t.conversation_id
    and e.evidence->>'originator_id'=t.originator_id) then
    return jsonb_build_object('state','provider_rejection_evidence_missing');
  end if;
  if public.simple_payout_state(t.couple_payout_id)<>'cancelled'
    or exists(select 1 from public.simple_payout_receipts receipt where receipt.payout_id=t.couple_payout_id) then
    return jsonb_build_object('state','previous_payout_not_terminal');
  end if;
  select * into strict c from public.contributions where id=p_contribution for share;
  select * into strict w from public.weddings where id=t.wedding_id and published_at is not null and archived_at is null for share;
  select * into strict saved from payout_setup_private.wedding_destinations
    where wedding_id=w.id and owner_id=w.client_owner_id for share;
  if c.payment_status<>'paid' or c.verified_provider_payment is not true or c.currency<>'KES'
    or c.provider_name<>'daraja' or c.payment_environment<>'live'
    or saved.recipient_revision is distinct from t.recipient_revision
    or saved.recipient_revision is distinct from public.simple_payout_kyc_hash(w.id)
    or saved.partner_slot not in (1,2) then
    return jsonb_build_object('state','couple_collection_or_destination_changed');
  end if;
  if public.simple_payout_available(w.id)<t.amount_minor then
    return jsonb_build_object('state','couple_balance_no_longer_available');
  end if;

  insert into public.simple_payout_requests(request_key,wedding_id,requested_by,amount_minor,currency,partner_slot,kyc_hash)
    values(request_key,w.id,w.client_owner_id,t.amount_minor,'KES',saved.partner_slot,saved.recipient_revision)
    returning id into payout_id;
  insert into public.simple_payout_events(payout_id,action_key,state,actor_id,system_event)
    values(payout_id,request_key,'requested',null,true);
  insert into public.simple_payout_claims(payout_id,claim_key,sender_id,reviewer_id,owner_solo,fee_minor,provider,claimed_at)
    values(payout_id,request_key,w.client_owner_id,w.client_owner_id,true,0,'daraja',clock_timestamp());
  insert into public.simple_payout_events(payout_id,action_key,state,actor_id,system_event)
    values(payout_id,extensions.gen_random_uuid(),'processing',null,true);
  insert into public.b2c_one_bid_pilot_retries(contribution_id,lane,transfer_id,previous_payout_id,replacement_payout_id,result_code)
    values(p_contribution,'couple',t.id,t.couple_payout_id,payout_id,t.result_code);
  update public.b2c_one_bid_pilot_transfers set couple_payout_id=payout_id,state='ready',callback_hash=null,
    shortcode=null,command_id=null,conversation_id=null,originator_id=null,provider_transaction_id=null,
    result_code=null,result_payload_sha256=null,claimed_at=null,confirmed_at=null where id=t.id;
  return jsonb_build_object('state','ready','lane','couple','amountMinor',t.amount_minor,'carryMinor',t.carry_minor);
exception when no_data_found then
  return jsonb_build_object('state','pilot_recipient_or_wedding_missing');
end;
$$;

revoke all on function public.b2c_one_bid_pilot_retry_rejected_couple(uuid) from public,anon,authenticated;
grant execute on function public.b2c_one_bid_pilot_retry_rejected_couple(uuid) to service_role;
