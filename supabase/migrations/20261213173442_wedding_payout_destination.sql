-- A destination record is self-attestation only. It grants no dispatch authority.
create schema if not exists payout_setup_private;
revoke all on schema payout_setup_private from public, anon, authenticated, service_role;

create table payout_setup_private.wedding_destinations (
  wedding_id uuid primary key references public.weddings(id) on delete cascade,
  owner_id uuid not null references public.profiles(id),
  partner_slot integer not null check (partner_slot in (1,2)),
  recipient_revision text not null check (recipient_revision ~ '^[0-9a-f]{64}$'),
  notice_version text not null check (notice_version='number-confirmation-v1'),
  confirmed_at timestamptz not null default statement_timestamp()
);
alter table payout_setup_private.wedding_destinations enable row level security;
revoke all on payout_setup_private.wedding_destinations from public, anon, authenticated, service_role;

create function public.wedding_payout_destination(p_wedding uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'state', case when d.wedding_id is null then 'not_saved'
      when d.recipient_revision is not distinct from public.simple_payout_kyc_hash(w.id) then 'self_confirmed'
      else 'details_changed' end,
    'partnerSlot',d.partner_slot, 'confirmedAt',d.confirmed_at
  )
  from public.weddings w left join payout_setup_private.wedding_destinations d
    on d.wedding_id=w.id and d.owner_id=w.client_owner_id
  where w.id=p_wedding and w.client_owner_id=auth.uid() and w.currency='KES';
$$;

create function public.save_wedding_payout_destination(
  p_wedding uuid,p_partner integer,p_revision text,p_international text,p_local text,p_risk_accepted boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); current_phone text; current_revision text;
begin
  if actor is null then raise exception 'DESTINATION: Wedding owner access required.'; end if;
  perform 1 from public.weddings w where w.id=p_wedding and w.client_owner_id=actor and w.currency='KES' for share;
  if not found then raise exception 'DESTINATION: Wedding owner access required.'; end if;
  if p_risk_accepted is distinct from true or p_partner is null or p_partner not in (1,2)
    or coalesce(p_international,'') !~ '^\+254[17][0-9]{8}$'
    or coalesce(p_local,'') !~ '^0[17][0-9]{8}$'
    or p_international is distinct from '+254'||substr(p_local,2) then
    raise exception 'DESTINATION: Enter the same number in both formats and accept the notice.';
  end if;
  select regexp_replace(case p_partner when 1 then k.partner1_phone else k.partner2_phone end,'[^0-9]','','g')
    into current_phone from public.wedding_kyc k where k.wedding_id=p_wedding for share;
  current_revision:=public.simple_payout_kyc_hash(p_wedding);
  if not public.kyc_is_complete(p_wedding) or current_revision is null or current_revision is distinct from p_revision then
    raise exception 'DESTINATION: Your saved details changed. Refresh this page and confirm again.';
  end if;
  if current_phone ~ '^0[17][0-9]{8}$' then current_phone:='254'||substr(current_phone,2); end if;
  if '+'||current_phone is distinct from p_international then
    raise exception 'DESTINATION: Both entries must match the selected partner’s saved number.';
  end if;
  insert into payout_setup_private.wedding_destinations as d
    (wedding_id,owner_id,partner_slot,recipient_revision,notice_version)
  values(p_wedding,actor,p_partner,current_revision,'number-confirmation-v1')
  on conflict(wedding_id) do update set
    owner_id=excluded.owner_id,partner_slot=excluded.partner_slot,recipient_revision=excluded.recipient_revision,
    notice_version=excluded.notice_version,confirmed_at=excluded.confirmed_at
  where (d.owner_id,d.partner_slot,d.recipient_revision,d.notice_version) is distinct from
    (excluded.owner_id,excluded.partner_slot,excluded.recipient_revision,excluded.notice_version);
  return public.wedding_payout_destination(p_wedding);
end;
$$;
revoke all on function public.wedding_payout_destination(uuid) from public, anon, authenticated, service_role;
revoke all on function public.save_wedding_payout_destination(uuid,integer,text,text,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.wedding_payout_destination(uuid) to authenticated;
grant execute on function public.save_wedding_payout_destination(uuid,integer,text,text,text,boolean) to authenticated;
