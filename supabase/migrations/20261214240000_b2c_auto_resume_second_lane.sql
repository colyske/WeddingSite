-- Resume a missing payout lane after the other lane is confirmed. This allows a
-- facilitator profile added later to receive already-earned eligible commission.
do $$
declare definition text; updated text;
  old_block text := $old$
  if exists(select 1 from public.b2c_one_bid_pilot_transfers where contribution_id=c.id) then
    return jsonb_build_object('state','already_staged');
  end if;
  if exists(select 1 from public.b2c_one_bid_pilot_transfers where wedding_id=w.id
    and state in ('ready','claimed','accepted','callback_pending','uncertain','held')) then
    return jsonb_build_object('state','transfer_already_in_flight');
  end if;
$old$;
  new_block text := $new$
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
$new$;
  old_declare text := 'available bigint;';
  new_declare text := 'available bigint; couple_already_staged boolean:=false; facilitator_already_staged boolean:=false;';
  old_couple text := $old$  if found and saved.recipient_revision is not distinct from public.simple_payout_kyc_hash(w.id)
    and saved.partner_slot in (1,2) and public.kyc_is_complete(w.id) then
    available:=public.b2c_daraja_available(w.id);
    select amount_minor,fee_minor into couple_minor,couple_fee from public.b2c_max_transfer_minor(available);
    if couple_minor is not null and couple_minor>=1000 then
      couple_carry:=greatest(available-couple_minor-couple_fee,0);
    else couple_minor:=0; couple_fee:=0; end if;
  else couple_minor:=0; couple_fee:=0; couple_carry:=0; end if;$old$;
  new_couple text := $new$  if not couple_already_staged and found
    and saved.recipient_revision is not distinct from public.simple_payout_kyc_hash(w.id)
    and saved.partner_slot in (1,2) and public.kyc_is_complete(w.id) then
    available:=public.b2c_daraja_available(w.id);
    select amount_minor,fee_minor into couple_minor,couple_fee from public.b2c_max_transfer_minor(available);
    if couple_minor is not null and couple_minor>=1000 then
      couple_carry:=greatest(available-couple_minor-couple_fee,0);
    else couple_minor:=0; couple_fee:=0; end if;
  else couple_minor:=0; couple_fee:=0; couple_carry:=0; end if;$new$;
  old_fac text := '  if facilitator_minor>0 then';
  new_fac text := '  if facilitator_minor>0 and not facilitator_already_staged then';
begin
  definition:=pg_get_functiondef('public.b2c_one_bid_pilot_prepare(uuid)'::regprocedure);
  updated:=replace(definition,old_block,new_block);
  updated:=replace(updated,old_declare,new_declare);
  updated:=replace(updated,old_couple,new_couple);
  updated:=replace(updated,old_fac,new_fac);
  if updated=definition or position('couple_already_staged' in updated)=0
    or position('not facilitator_already_staged' in updated)=0 then
    raise exception 'Could not update automatic payout lane resume logic.';
  end if;
  execute updated;
end $$;

do $$
declare definition text; updated text;
  old_block text := $old$and (not exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id)
        or exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id and t.state='ready'))$old$;
  new_block text := $new$and (not exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id)
        or exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id and t.state='ready')
        or (exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id and t.lane='couple' and t.state='confirmed')
          and not exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id and t.lane='facilitator')
          and exists(select 1 from public.referral_attributions a join public.referral_accounts ra on ra.user_id=a.referrer_id
            where a.wedding_id=w.id and a.eligible and ra.opted_in))
        or (exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id and t.lane='facilitator' and t.state='confirmed')
          and not exists(select 1 from public.b2c_one_bid_pilot_transfers t where t.contribution_id=c.id and t.lane='couple')
          and exists(select 1 from payout_setup_private.wedding_destinations d where d.wedding_id=w.id
            and d.owner_id=w.client_owner_id and d.recipient_revision=public.simple_payout_kyc_hash(w.id))))$new$;
begin
  definition:=pg_get_functiondef('public.b2c_auto_candidates()'::regprocedure);
  updated:=replace(definition,old_block,new_block);
  if updated=definition then raise exception 'Could not update automatic payout candidate resume rules.'; end if;
  execute updated;
end $$;

