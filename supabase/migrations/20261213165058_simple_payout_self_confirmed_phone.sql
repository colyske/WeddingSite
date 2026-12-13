-- A self-confirmed number can enter the manual queue, never automatic dispatch.
create table public.simple_payout_self_confirmations (
  payout_id uuid primary key references public.simple_payout_requests(id) on delete restrict,
  actor_id uuid not null references public.profiles(id),
  notice_version text not null check (notice_version='number-confirmation-v1'),
  accepted_at timestamptz not null default clock_timestamp()
);
alter table public.simple_payout_self_confirmations enable row level security;
revoke all on public.simple_payout_self_confirmations from public, anon, authenticated, service_role;

create function public.simple_payout_submit_self_confirmed(
  p_key uuid,p_wedding uuid,p_amount bigint,p_partner integer,p_confirmed boolean,
  p_processing_fee bigint,p_policy_revision bigint,p_recipient_hash text,
  p_phone_first text,p_phone_second text,p_risk_accepted boolean
) returns uuid
language plpgsql security definer set search_path='' set row_security=off as $$
declare requested_id uuid; prior_id uuid; saved text; snapshot jsonb;
begin
  if auth.uid() is null or not exists(select 1 from public.weddings where id=p_wedding and client_owner_id=auth.uid()) then
    raise exception 'SIMPLE_PAYOUT: Wedding owner access required.';
  end if;
  if p_risk_accepted is distinct from true or
      coalesce(p_phone_first,'') !~ '^\+254[17][0-9]{8}$' or p_phone_first is distinct from p_phone_second then
    raise exception 'SIMPLE_PAYOUT: Enter the same +254 number twice and acknowledge the risk.';
  end if;

  perform public.simple_payout_lock(p_wedding);
  select id into prior_id from public.simple_payout_requests where request_key=p_key and wedding_id=p_wedding
    and requested_by=auth.uid();
  if prior_id is not null and not exists(select 1 from public.simple_payout_self_confirmations where payout_id=prior_id) then
    raise exception 'SIMPLE_PAYOUT: This request already used a different confirmation method. Check your payout history.';
  end if;

  requested_id := public.simple_payout_submit(p_key,p_wedding,p_amount,p_partner,p_confirmed,
    p_processing_fee,p_policy_revision,p_recipient_hash);
  snapshot := public.simple_payout_recipient(requested_id);
  saved := regexp_replace(coalesce(snapshot->>'phone',''),'[^0-9]','','g');
  if saved ~ '^0[17][0-9]{8}$' then saved := '254'||substr(saved,2); end if;
  if '+'||saved is distinct from p_phone_first then
    raise exception 'SIMPLE_PAYOUT: The confirmed number does not match the saved payout recipient.';
  end if;
  if prior_id is null then
    insert into public.simple_payout_self_confirmations(payout_id,actor_id,notice_version)
      values(requested_id,auth.uid(),'number-confirmation-v1');
    insert into public.simple_payout_events(payout_id,action_key,state,reason,actor_id)
      values(requested_id,extensions.gen_random_uuid(),'hold','recipient_check',auth.uid());
  end if;
  return requested_id;
end;
$$;
revoke all on function public.simple_payout_submit_self_confirmed(uuid,uuid,bigint,integer,boolean,bigint,bigint,text,text,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.simple_payout_submit_self_confirmed(uuid,uuid,bigint,integer,boolean,bigint,bigint,text,text,text,boolean) to authenticated;

create function public.simple_payout_guard_self_confirmed_claim() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.simple_payout_self_confirmations where payout_id=new.payout_id) and
    (new.owner_solo or new.reviewer_id=new.sender_id or not exists(
      select 1 from public.simple_payout_events e where e.payout_id=new.payout_id and e.state='reviewed' and e.actor_id=new.reviewer_id
    )) then
    raise exception 'SIMPLE_PAYOUT: A second authorized staff member must review this self-confirmed recipient before sending.';
  end if;
  return new;
end;
$$;
revoke all on function public.simple_payout_guard_self_confirmed_claim() from public, anon, authenticated, service_role;
create trigger simple_payout_guard_self_confirmed_claim before insert on public.simple_payout_claims
  for each row execute function public.simple_payout_guard_self_confirmed_claim();
