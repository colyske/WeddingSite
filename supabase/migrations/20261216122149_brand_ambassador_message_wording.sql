CREATE OR REPLACE FUNCTION public.facilitator_payout_submit(p_key uuid, p_user uuid, p_amount bigint, p_currency text, p_recipient_hash text, p_confirmed boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
declare a public.referral_accounts; prior public.facilitator_payout_requests; result uuid;
  current_hash text; earned numeric; committed numeric;
begin
  perform pg_advisory_xact_lock(71110001);
  if public.current_platform_role() not in ('owner','superadmin') then raise exception 'FACILITATOR_PAYOUT: Leadership access required.'; end if;
  if auth.uid() is null or p_key is null or p_user is null or p_amount is null or p_amount<=0
    or p_amount>9007199254740991 or p_currency is distinct from 'KES' or p_confirmed is distinct from true then
    raise exception 'FACILITATOR_PAYOUT: Confirm a valid KES amount and recipient.'; end if;
  select * into prior from public.facilitator_payout_requests where request_key=p_key;
  if found then
    if (prior.facilitator_id,prior.amount_minor,prior.currency,prior.recipient_hash)
       is distinct from (p_user,p_amount,p_currency,p_recipient_hash) then
      raise exception 'FACILITATOR_PAYOUT: Request retry changed. Refresh payout history.'; end if;
    return prior.id;
  end if;
  select * into a from public.referral_accounts where user_id=p_user for share;
  if not found or length(btrim(coalesce(a.facilitator_full_name,''))) not between 2 and 120
    or coalesce(a.mpesa_number,'') !~ '^[0-9]{8,15}$' then
    raise exception 'FACILITATOR_PAYOUT: Save a full name and valid M-Pesa number in the Brand Ambassador profile first.'; end if;
  current_hash:=encode(extensions.digest(jsonb_build_object('name',a.facilitator_full_name,'phone',a.mpesa_number)::text,'sha256'),'hex');
  if p_recipient_hash is distinct from current_hash then
    raise exception 'FACILITATOR_PAYOUT: Recipient details changed. Refresh and confirm the current number.'; end if;
  earned:=public.facilitator_commission_earned(p_user,p_currency);
  select coalesce(sum(r.amount_minor) filter(where public.facilitator_payout_state(r.id)='paid'),0)
       + coalesce(sum(r.amount_minor) filter(where public.facilitator_payout_state(r.id) in ('requested','processing','hold')),0)
    into committed from public.facilitator_payout_requests r
    where r.facilitator_id=p_user and r.currency=p_currency;
  if p_amount::numeric>greatest(earned::numeric-committed,0) then
    raise exception 'FACILITATOR_PAYOUT: Amount exceeds earned commission available after recorded and pending payouts.'; end if;
  insert into public.facilitator_payout_requests(request_key,facilitator_id,amount_minor,currency,
    recipient_name,mpesa_number,recipient_hash,requested_by)
    values(p_key,p_user,p_amount,p_currency,a.facilitator_full_name,a.mpesa_number,current_hash,auth.uid())
    returning id into result;
  insert into public.facilitator_payout_events(payout_id,action_key,state,actor_id)
    values(result,p_key,'requested',auth.uid());
  return result;
end; $function$;

CREATE OR REPLACE FUNCTION public.facilitator_payout_action(p_id uuid, p_key uuid, p_action text, p_reason text, p_reference text, p_recipient_confirmed boolean, p_confirmed boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
declare
  r public.facilitator_payout_requests;
  current_state text;
  ref text:=upper(btrim(coalesce(p_reference,'')));
  old public.facilitator_payout_events;
  collision boolean;
begin
  if public.current_platform_role() not in ('owner','superadmin') then
    raise exception 'FACILITATOR_PAYOUT: Leadership access required.';
  end if;
  select * into strict r from public.facilitator_payout_requests where id=p_id for update;
  if p_key is null or p_confirmed is distinct from true or p_recipient_confirmed is null
    or p_action not in ('hold','processing','paid','cancelled')
    or (p_action='hold' and p_reason not in ('recipient_check','commission_review','operator_unavailable','outcome_uncertain','other_review'))
    or (p_action<>'hold' and p_reason is not null)
    or (p_action<>'paid' and p_reference is not null)
    or (p_action<>'paid' and p_recipient_confirmed) then
    raise exception 'FACILITATOR_PAYOUT: Invalid confirmed action.';
  end if;
  select * into old from public.facilitator_payout_events where action_key=p_key;
  if found then
    if old.payout_id<>p_id or old.state<>p_action or old.reason is distinct from p_reason
      or old.transaction_reference is distinct from (case when p_action='paid' then ref else null end)
      or old.actor_id<>auth.uid() then
      raise exception 'FACILITATOR_PAYOUT: Action retry changed. Refresh history; do not resend.';
    end if;
    return jsonb_build_object('state',public.facilitator_payout_state(p_id),'replayed',true);
  end if;
  current_state:=public.facilitator_payout_state(p_id);
  if current_state in ('paid','cancelled') then
    raise exception 'FACILITATOR_PAYOUT: Terminal record cannot be changed.';
  end if;
  if p_action='processing' then
    if current_state<>'requested' or p_recipient_confirmed is distinct from true then
      raise exception 'FACILITATOR_PAYOUT: Confirm the unchanged Brand Ambassador name and M-Pesa number before processing.';
    end if;
    if exists(select 1 from public.referral_accounts a where a.user_id=r.facilitator_id
      and encode(extensions.digest(jsonb_build_object('name',a.facilitator_full_name,'phone',a.mpesa_number)::text,'sha256'),'hex') is distinct from r.recipient_hash) then
      raise exception 'FACILITATOR_PAYOUT: Recipient profile changed. Cancel this request and create a new one after review.';
    end if;
  end if;
  if p_action='paid' then
    if current_state not in ('processing','hold') or p_recipient_confirmed is distinct from true
      or ref !~ '^[A-Z0-9][A-Z0-9._:-]{0,119}$' then
      raise exception 'FACILITATOR_PAYOUT: Confirm the completed transfer recipient and enter its actual M-Pesa transaction reference.';
    end if;
    collision:=exists(select 1 from public.facilitator_payout_events where transaction_reference=ref)
      or exists(select 1 from public.simple_payout_receipts where provider='daraja' and transaction_reference=ref)
      or exists(select 1 from public.manual_payout_receipts where provider='daraja' and transaction_reference=ref)
      or exists(select 1 from public.b2c_callback_events where kind='result' and evidence->>'result_code'='0'
        and upper(evidence->>'transaction_id')=ref);
    if collision then
      insert into public.facilitator_payout_events(payout_id,action_key,state,reason,actor_id)
        values(p_id,p_key,'hold','outcome_uncertain',auth.uid());
      return jsonb_build_object('state','hold','conflict',true,'message','Reference already used; hold the record and verify the M-Pesa transaction. Do not resend.');
    end if;
  end if;
  if p_action='cancelled' and current_state<>'requested' then
    raise exception 'FACILITATOR_PAYOUT: Only a request not yet in processing can be cancelled.';
  end if;
  insert into public.facilitator_payout_events(payout_id,action_key,state,reason,transaction_reference,actor_id)
    values(p_id,p_key,p_action,p_reason,case when p_action='paid' then ref else null end,auth.uid());
  return jsonb_build_object('state',p_action,'recorded',true);
end; $function$;

CREATE OR REPLACE FUNCTION public.facilitator_own_payout_profile(p_full_name text DEFAULT NULL::text, p_mpesa_number text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_profile public.referral_accounts;
  v_checked timestamptz;
begin
  if v_user is null then raise exception 'Referral authentication required.'; end if;
  if p_full_name is null and p_mpesa_number is null then
    select a.* into v_profile from public.referral_accounts a where a.user_id=v_user;
  else
    if p_full_name is null or length(btrim(p_full_name)) not between 2 and 120
       or p_mpesa_number is null or p_mpesa_number !~ '^254[17][0-9]{8}$' then
      raise exception 'Invalid Brand Ambassador payout profile.';
    end if;
    update public.referral_accounts a set facilitator_full_name=btrim(p_full_name),mpesa_number=p_mpesa_number
      where a.user_id=v_user returning a.* into v_profile;
  end if;
  if not found then return null; end if;
  select evidence.checked_at into v_checked from public.facilitator_recipient_name_checks evidence
    where evidence.facilitator_id=v_user and evidence.recipient_revision=v_profile.payout_recipient_revision and evidence.name_matches;
  return jsonb_build_object('fullName',coalesce(v_profile.facilitator_full_name,''),
    'mpesaNumber',coalesce(v_profile.mpesa_number,''),'recipientRevision',v_profile.payout_recipient_revision,
    'registeredNameCheckedAt',v_checked);
end $function$;
