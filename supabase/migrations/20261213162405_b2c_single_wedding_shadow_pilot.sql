-- Read-only pilot observation. No requests, claims, policy changes or provider calls.
create function public.b2c_pilot_observation(p_wedding_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  w public.weddings;
  p public.b2c_policy;
  evidence jsonb;
  facilitator_ready boolean;
  couple_ready boolean;
  claims_exist boolean;
begin
  perform public.b2c_require_service();
  select * into w from public.weddings where id=p_wedding_id;
  if not found then return null; end if;
  select * into p from public.b2c_policy where singleton;
  select jsonb_build_object(
    'count',count(*),
    'grossMinor',coalesce(sum(c.paid_amount_minor),0)::text,
    'coupleNetMinor',coalesce(sum(c.net_paid_minor),0)::text,
    'facilitatorEarnedMinor',coalesce(sum(floor(coalesce(b.basis_minor,0)::numeric * coalesce(cp.rate_basis_points,0) / 10000)),0)::text,
    'feePendingCount',count(*) filter(where c.provider_fee_pending or c.provider_fee_minor is null),
    'approvedSettlementCount',count(*) filter(where exists (
      select 1 from public.manual_payout_settlements s
      join public.b2c_custody_bindings cb on cb.custody_id=s.custody_id
      where s.contribution_id=c.id and s.custody_id=any(p.custody_ids)
        and cb.shortcode=p.shortcode and cb.funding_evidence=p.funding_reference
    )))
    into evidence
    from public.contributions c
    left join public.referral_balances b on b.contribution_id=c.id
    left join public.referral_contribution_policy cp on cp.contribution_id=c.id
    where c.wedding_id=w.id and c.currency=w.currency and c.provider_name='daraja'
      and c.payment_environment='live' and c.payment_status='paid'
      and c.verified_provider_payment and c.settlement_route='platform_wallet';
  select exists (
    select 1 from public.manual_payout_recipients r
    join public.b2c_reviewed_destinations v on v.recipient_id=r.id
    join public.b2c_destinations d on d.recipient_id=r.id and d.msisdn=v.msisdn
    where r.wedding_id=w.id and r.id=any(p.recipient_ids) and r.provider='daraja' and r.currency='KES'
      and not exists (select 1 from public.manual_payout_recipients n
        where n.wedding_id=r.wedding_id and n.provider=r.provider and n.currency=r.currency and n.revision>r.revision)
  ) into couple_ready;
  select exists (
    select 1 from public.referral_attributions r
    join public.referral_accounts a on a.user_id=r.referrer_id and a.opted_in
    join public.facilitator_recipient_name_checks c on c.facilitator_id=a.user_id
      and c.recipient_revision=a.payout_recipient_revision and c.name_matches
    where r.wedding_id=w.id and r.eligible
      and not exists(select 1 from public.referral_eligibility_events ex where ex.wedding_id=w.id)
  ) into facilitator_ready;
  select exists (
    select 1 from public.manual_payout_requests r
    join public.manual_payout_claims c on c.payout_id=r.id where r.wedding_id=w.id
  ) into claims_exist;
  return jsonb_build_object('currency',w.currency,'published',w.published_at is not null and w.archived_at is null,
    'paymentEvidence',evidence,'policyEnabled',coalesce(p.enabled,false),
    'autoApprovalConfigured',not coalesce(p.require_four_eyes,true),
    'limitsConfigured',p.per_payout_minor is not null and p.daily_minor is not null and p.payout_fee_minor is not null,
    'fundingConfigured',p.contract_reference is not null and p.funding_reference is not null and cardinality(p.custody_ids)>0,
    'coupleRecipientEvidence',couple_ready,'facilitatorNameEvidence',facilitator_ready,'coupleHasPriorClaim',claims_exist);
end;
$$;
revoke all on function public.b2c_pilot_observation(uuid) from public, anon, authenticated, service_role;
grant execute on function public.b2c_pilot_observation(uuid) to service_role;
