-- Keep automated payout readiness bound to the exact saved facilitator recipient.
-- A name match is supporting evidence only; it authorizes no transfer.
alter table public.referral_accounts
  add column payout_recipient_revision uuid not null default extensions.gen_random_uuid();

create function public.rotate_facilitator_payout_recipient() returns trigger
language plpgsql set search_path='' as $$
begin
  if (new.facilitator_full_name, new.mpesa_number) is distinct from
     (old.facilitator_full_name, old.mpesa_number) then
    new.payout_recipient_revision := extensions.gen_random_uuid();
  end if;
  return new;
end $$;
revoke all on function public.rotate_facilitator_payout_recipient() from public, anon, authenticated, service_role;
create trigger rotate_facilitator_payout_recipient
  before update of facilitator_full_name, mpesa_number on public.referral_accounts
  for each row execute function public.rotate_facilitator_payout_recipient();

create table public.facilitator_recipient_name_checks (
  facilitator_id uuid not null references public.referral_accounts(user_id) on delete restrict,
  recipient_revision uuid not null,
  name_matches boolean not null,
  checked_at timestamptz not null default clock_timestamp(),
  primary key (facilitator_id, recipient_revision)
);
alter table public.facilitator_recipient_name_checks enable row level security;
revoke all on public.facilitator_recipient_name_checks from public, anon, authenticated, service_role;

-- Only the server endpoint can attest a match after a successful provider reply.
create function public.facilitator_record_recipient_name_check(p_user_id uuid, p_recipient_revision uuid, p_name_matches boolean) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Recipient name evidence is server-only.';
  end if;
  if p_name_matches is null then raise exception 'A confirmed check result is required.'; end if;
  perform 1 from public.referral_accounts a
    where a.user_id=p_user_id and a.payout_recipient_revision=p_recipient_revision
      and length(btrim(a.facilitator_full_name)) between 2 and 120
      and a.mpesa_number ~ '^254[17][0-9]{8}$'
    for share;
  if not found then return false; end if;
  insert into public.facilitator_recipient_name_checks(facilitator_id,recipient_revision,name_matches)
    values(p_user_id,p_recipient_revision,p_name_matches)
    on conflict (facilitator_id,recipient_revision) do update set name_matches=excluded.name_matches,checked_at=excluded.checked_at;
  return true;
end $$;
revoke all on function public.facilitator_record_recipient_name_check(uuid,uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.facilitator_record_recipient_name_check(uuid,uuid,boolean) to service_role;

-- Existing self-scoped profile RPC; API responses omit the internal revision.
create or replace function public.facilitator_own_payout_profile(
  p_full_name text default null,
  p_mpesa_number text default null
) returns jsonb
language plpgsql security definer set search_path=''
as $$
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
      raise exception 'Invalid facilitator payout profile.';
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
end $$;
