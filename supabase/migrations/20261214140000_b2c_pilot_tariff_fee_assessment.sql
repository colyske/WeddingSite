-- Resolve the already verified KES 50 collection's pending fee from Safaricom's
-- published Paybill Standard Tariff. This records the tariff basis explicitly;
-- it does not create or infer a payment event.
create table public.provider_fee_tariff_assessments (
  id uuid primary key default extensions.gen_random_uuid(),
  contribution_id uuid not null unique references public.contributions(id) on delete restrict,
  provider text not null check (provider='daraja'),
  amount_minor bigint not null check (amount_minor between 100 and 10000),
  fee_minor bigint not null check (fee_minor=0),
  tariff_basis text not null check (tariff_basis='paybill-standard-kes-1-100'),
  tariff_url text not null check (tariff_url='https://www.safaricom.co.ke/images/Downloads/paybill-standard-tariff.pdf'),
  assessed_at timestamptz not null default clock_timestamp()
);
alter table public.provider_fee_tariff_assessments enable row level security;
revoke all on public.provider_fee_tariff_assessments from public,anon,authenticated,service_role;
create trigger provider_fee_tariff_assessment_immutable before update or delete
  on public.provider_fee_tariff_assessments for each row execute function public.manual_payout_immutable();

create function public.record_daraja_pilot_tariff_fee(p_contribution uuid) returns jsonb
language plpgsql security definer set search_path='' set row_security=off as $$
declare c public.contributions; assessment public.provider_fee_tariff_assessments;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Service role required.'; end if;
  perform pg_advisory_xact_lock(71110001);
  if p_contribution is distinct from 'd650bb8e-2d11-401d-beb3-dc682f726f2f'::uuid then
    return jsonb_build_object('state','pilot_scope_mismatch');
  end if;
  select * into strict c from public.contributions where id=p_contribution for update;
  select * into assessment from public.provider_fee_tariff_assessments where contribution_id=c.id;
  if found then
    if assessment.amount_minor=c.pledged_amount_minor and assessment.fee_minor=0
      and c.provider_fee_minor=0 and not c.provider_fee_pending then
      return jsonb_build_object('state','already_assessed','fee_minor',0);
    end if;
    return jsonb_build_object('state','fee_assessment_conflict');
  end if;
  if c.provider_name is distinct from 'daraja' or c.payment_environment is distinct from 'live'
    or c.payment_status is distinct from 'paid' or c.verified_provider_payment is not true
    or c.currency is distinct from 'KES' or c.pledged_amount_minor is distinct from 5000
    or c.provider_fee_pending is not true or c.provider_fee_minor is not null then
    return jsonb_build_object('state','verified_collection_or_tariff_band_mismatch');
  end if;
  insert into public.provider_fee_tariff_assessments(contribution_id,provider,amount_minor,fee_minor,tariff_basis,tariff_url)
    values(c.id,'daraja',c.pledged_amount_minor,0,'paybill-standard-kes-1-100',
      'https://www.safaricom.co.ke/images/Downloads/paybill-standard-tariff.pdf') returning * into assessment;
  update public.contributions set provider_fee_minor=0,provider_fee_pending=false where id=c.id;
  return jsonb_build_object('state','assessed','fee_minor',0,'assessment_id',assessment.id);
end;
$$;
revoke all on function public.record_daraja_pilot_tariff_fee(uuid) from public,anon,authenticated,service_role;
grant execute on function public.record_daraja_pilot_tariff_fee(uuid) to service_role;
