-- Facilitator commission is a platform liability and can be paid independently
-- of couple KYC. Missing couple setup must hold only the couple's own transfer.
do $$
declare definition text; updated text;
  old_block text := $old$
  if not found or saved.recipient_revision is distinct from public.simple_payout_kyc_hash(w.id)
    or saved.partner_slot not in (1,2) or not public.kyc_is_complete(w.id) then
    return jsonb_build_object('state','couple_destination_or_kyc_needed');
  end if;
  available:=public.b2c_daraja_available(w.id);
  select amount_minor,fee_minor into couple_minor,couple_fee from public.b2c_max_transfer_minor(available);
  if couple_minor is not null and couple_minor>=1000 then
    couple_carry:=greatest(available-couple_minor-couple_fee,0);
  else couple_minor:=0; couple_fee:=0; end if;
$old$;
  new_block text := $new$
  if found and saved.recipient_revision is not distinct from public.simple_payout_kyc_hash(w.id)
    and saved.partner_slot in (1,2) and public.kyc_is_complete(w.id) then
    available:=public.b2c_daraja_available(w.id);
    select amount_minor,fee_minor into couple_minor,couple_fee from public.b2c_max_transfer_minor(available);
    if couple_minor is not null and couple_minor>=1000 then
      couple_carry:=greatest(available-couple_minor-couple_fee,0);
    else couple_minor:=0; couple_fee:=0; end if;
  else couple_minor:=0; couple_fee:=0; couple_carry:=0; end if;
$new$;
begin
  definition:=pg_get_functiondef('public.b2c_one_bid_pilot_prepare(uuid)'::regprocedure);
  updated:=replace(definition,old_block,new_block);
  if updated=definition then raise exception 'Could not update the current automatic payout stage function.'; end if;
  execute updated;
end $$;

