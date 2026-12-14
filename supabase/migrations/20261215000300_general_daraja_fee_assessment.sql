-- Replace the one-contribution fee pilot with the merchant's configured
-- Business Bouquet tariff: Safaricom places collection charges on the payer,
-- so the merchant-side collection fee is zero for every verified collection.
alter table public.provider_fee_tariff_assessments
  drop constraint provider_fee_tariff_assessments_amount_minor_check,
  drop constraint provider_fee_tariff_assessments_tariff_basis_check;

alter table public.provider_fee_tariff_assessments
  add constraint provider_fee_tariff_assessments_amount_minor_check check (amount_minor > 0),
  add constraint provider_fee_tariff_assessments_tariff_basis_check
    check (tariff_basis in ('paybill-standard-kes-1-100','business-bouquet-zero-merchant-fee'));

create or replace function public.record_daraja_pilot_tariff_fee(p_contribution uuid) returns jsonb
language plpgsql security definer set search_path='' set row_security=off as $$
declare c public.contributions; assessment public.provider_fee_tariff_assessments;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Service role required.'; end if;
  perform pg_advisory_xact_lock(71110001);
  select * into strict c from public.contributions where id=p_contribution for update;
  select * into assessment from public.provider_fee_tariff_assessments where contribution_id=c.id;
  if found then
    if assessment.amount_minor=c.pledged_amount_minor and assessment.fee_minor=0
      and assessment.tariff_basis='business-bouquet-zero-merchant-fee'
      and c.provider_fee_minor=0 and not c.provider_fee_pending then
      return jsonb_build_object('state','already_assessed','fee_minor',0);
    end if;
    return jsonb_build_object('state','fee_assessment_conflict');
  end if;
  if c.provider_name is distinct from 'daraja' or c.payment_environment is distinct from 'live'
    or c.payment_status is distinct from 'paid' or c.verified_provider_payment is not true
    or c.currency is distinct from 'KES' or c.settlement_route is distinct from 'platform_wallet'
    or c.pledged_amount_minor is null or c.pledged_amount_minor <= 0
    or c.provider_fee_pending is not true or c.provider_fee_minor is not null then
    return jsonb_build_object('state','verified_collection_or_tariff_band_mismatch');
  end if;
  insert into public.provider_fee_tariff_assessments(contribution_id,provider,amount_minor,fee_minor,tariff_basis,tariff_url)
    values(c.id,'daraja',c.pledged_amount_minor,0,'business-bouquet-zero-merchant-fee',
      'https://www.safaricom.co.ke/images/Downloads/paybill-standard-tariff.pdf') returning * into assessment;
  update public.contributions set provider_fee_minor=0,provider_fee_pending=false where id=c.id;
  return jsonb_build_object('state','assessed','fee_minor',0,'assessment_id',assessment.id);
end;
$$;
revoke all on function public.record_daraja_pilot_tariff_fee(uuid) from public,anon,authenticated,service_role;
grant execute on function public.record_daraja_pilot_tariff_fee(uuid) to service_role;