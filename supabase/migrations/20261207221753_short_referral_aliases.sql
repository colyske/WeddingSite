-- Give every facilitator a readable short referral alias while preserving all existing long codes.
-- Short aliases are checked only through the authenticated/server-side registration flow.

alter table public.referral_accounts
  add column short_code text;

create function public.allocate_referral_short_code() returns text
language plpgsql volatile security definer
set search_path='' set row_security=off as $$
declare
  alphabet constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
  code_length integer := 4;
  used_count numeric;
  candidate text;
  i integer;
begin
  -- Serialize allocation so backfills and concurrent opt-ins cannot choose the same alias.
  perform pg_catalog.pg_advisory_xact_lock(685394867218::bigint);
  loop
    if code_length > 32 then
      raise exception 'Short referral code space exhausted.';
    end if;
    select count(*)::numeric into used_count
      from public.referral_accounts
      where pg_catalog.length(short_code) = code_length;
    if used_count >= pg_catalog.power(pg_catalog.length(alphabet)::numeric, code_length::numeric) then
      code_length := code_length + 1;
      continue;
    end if;
    candidate := '';
    for i in 1..code_length loop
      candidate := candidate || pg_catalog.substr(
        alphabet,
        (pg_catalog.get_byte(extensions.gen_random_bytes(1), 0) % pg_catalog.length(alphabet)) + 1,
        1
      );
    end loop;
    if not exists (
      select 1 from public.referral_accounts where short_code = candidate
    ) then
      return candidate;
    end if;
  end loop;
end $$;

revoke all on function public.allocate_referral_short_code()
  from public, anon, authenticated, service_role;

alter table public.referral_accounts
  alter column short_code set default public.allocate_referral_short_code();

do $backfill$
declare account_user uuid;
begin
  for account_user in
    select user_id from public.referral_accounts
    where short_code is null order by user_id
  loop
    update public.referral_accounts
      set short_code = public.allocate_referral_short_code()
      where user_id = account_user and short_code is null;
  end loop;
end $backfill$;

alter table public.referral_accounts
  alter column short_code set not null,
  add constraint referral_accounts_short_code_key unique (short_code),
  add constraint referral_accounts_short_code_format
    check (short_code ~ '^[a-hjkmnp-z2-9]{4,32}$');

create or replace function public.referral_set_consent(p_opted_in boolean,p_terms_version text) returns jsonb
language plpgsql security definer set search_path='' set row_security=off as $$
declare a public.referral_accounts;
begin
  if auth.uid() is null then raise exception 'Referral authentication required.'; end if;
  if p_opted_in is null or p_terms_version is distinct from 'client-referrals-v1' then
    raise exception 'Review the current referral terms.'; end if;
  insert into public.referral_accounts(user_id,opted_in,terms_version)
    values(auth.uid(),p_opted_in,p_terms_version)
    on conflict(user_id) do update set opted_in=excluded.opted_in,terms_version=excluded.terms_version,
      consent_at=pg_catalog.clock_timestamp()
    returning * into a;
  insert into public.referral_consent_history(user_id,opted_in,terms_version)
    values(auth.uid(),p_opted_in,p_terms_version);
  return jsonb_build_object('code',a.code,'short_code',a.short_code,'opted_in',a.opted_in,
    'terms_version',a.terms_version,'consent_at',a.consent_at);
end $$;

create or replace function public.referral_register_intent(p_creator uuid,p_code text,p_is_default boolean) returns uuid
language plpgsql security definer set search_path='' set row_security=off as $$
declare r uuid; result uuid;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Referral registration is server-only.'; end if;
  if p_creator is null or p_is_default is null or p_code is null
    or p_code !~ '^([a-f0-9]{32}|[a-hjkmnp-z2-9]{4,32})$'
    or (p_is_default and p_code is distinct from '3b79b3fbb32894bf82dbaf21d2765deb') then
    raise exception 'Invalid referral registration.';
  end if;
  perform 1 from public.profiles where id=p_creator for update;
  if not found then raise exception 'Referral registration profile is unavailable.'; end if;
  select id into result from public.referral_intents where creator_id=p_creator
    order by captured_at desc limit 1 for update;
  if found then return result; end if;
  select user_id into r from public.referral_accounts
    where (code=p_code or short_code=p_code) and opted_in for share;
  if not found then raise exception 'Invalid or withdrawn referral code.'; end if;
  if r=p_creator then raise exception 'Self referral is not allowed.'; end if;
  insert into public.referral_intents(creator_id,referrer_id,is_default,eligible)
    values(p_creator,r,p_is_default,true) returning id into result;
  return result;
end $$;

create or replace function public.referral_capture_internal(p_code text,p_is_default boolean) returns uuid
language plpgsql security definer set search_path='' set row_security=off as $$
declare r uuid; existing public.referral_intents;
begin
  if auth.uid() is null then raise exception 'Referral authentication required.'; end if;
  perform 1 from public.profiles where id=auth.uid() for update;
  select * into existing from public.referral_intents
    where creator_id=auth.uid() order by captured_at desc limit 1 for update;
  if found then
    if existing.state='pending' and existing.is_default and not p_is_default then
      select user_id into r from public.referral_accounts
        where (code=p_code or short_code=p_code) and opted_in for share;
      if not found then raise exception 'Invalid or withdrawn referral code.'; end if;
      if r=auth.uid() then raise exception 'Self referral is not allowed.'; end if;
      update public.referral_intents set referrer_id=r,is_default=false
        where id=existing.id and state='pending' and is_default;
    end if;
    return existing.id;
  end if;
  raise exception 'Referral links are only available during new account registration.';
end $$;

create or replace function public.referral_my_summary_legacy() returns jsonb
language plpgsql stable security definer set search_path='' set row_security=off as $$
begin
  if auth.uid() is null then raise exception 'Referral authentication required.'; end if;
  return jsonb_build_object(
    'account',(select jsonb_build_object('code',a.code,'short_code',a.short_code,'opted_in',a.opted_in,
      'consent_at',a.consent_at,'terms_version',a.terms_version) from public.referral_accounts a where user_id=auth.uid()),
    'referral_count',(select count(*) from public.referral_attributions where referrer_id=auth.uid()),
    'weddings',coalesce((select jsonb_agg(x) from (
      select a.wedding_id as reference,a.eligible,b.currency,
        exists(select 1 from public.referral_eligibility_events e where e.wedding_id=a.wedding_id) as excluded_by_account_link,
        coalesce(sum(b.basis_minor),0)::text as verified_basis_minor,
        coalesce(sum(b.held_estimate_minor),0)::text as held_estimate_minor,
        '0'::text as payable_minor,'held'::text as status
      from public.referral_attributions a left join public.referral_balances b on b.wedding_id=a.wedding_id
      where a.referrer_id=auth.uid() group by a.wedding_id,a.eligible,b.currency order by a.wedding_id,b.currency
    ) x),'[]'::jsonb),'payable_minor','0','payouts_enabled',false,
    'hold_reasons',array['platform_settlement_unverified','platform_cost_inventory_incomplete',
      'platform_commitment_inventory_unverified','payouts_not_supported']);
end $$;
