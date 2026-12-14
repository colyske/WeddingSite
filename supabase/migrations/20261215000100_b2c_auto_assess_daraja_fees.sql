-- Let the automatic queue reconcile the Safaricom collection tariff before
-- deciding whether verified live KES funds can be paid out.
create or replace function public.b2c_auto_candidates() returns jsonb
language plpgsql stable security definer set search_path='' set row_security=off as $$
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
        or public.b2c_daraja_available(w.id)>=1000 or exists(
        select 1 from public.referral_attributions a join public.referral_accounts ra on ra.user_id=a.referrer_id
        where a.wedding_id=w.id and a.eligible and ra.opted_in
          and public.facilitator_commission_earned(ra.user_id,'KES')>=1000))
    order by c.created_at,c.id limit 50
  ) x),'[]'::jsonb);
end $$;
revoke all on function public.b2c_auto_candidates() from public,anon,authenticated;
grant execute on function public.b2c_auto_candidates() to service_role;

