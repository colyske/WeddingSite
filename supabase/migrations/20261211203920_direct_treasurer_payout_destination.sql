-- Let a wedding owner save the Treasurer's payout destination directly.
-- Preserve the existing invitation-based profile workflow for existing teams.
create or replace function public.get_wedding_treasurer_payout_profile(p_wedding_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' set row_security=off as $$
begin
  if auth.uid() is null or not exists(
    select 1 from public.weddings w where w.id=p_wedding_id and (
      w.client_owner_id=auth.uid() or exists(select 1 from public.wedding_team_members m
        where m.wedding_id=w.id and m.user_id=auth.uid() and m.role='treasurer'
          and m.revoked_at is null and (m.expires_at is null or m.expires_at>now()))
    )
  ) then raise exception 'Wedding owner or Treasurer access required.'; end if;
  return (select jsonb_build_object('full_name',p.full_name,'mpesa_phone',p.mpesa_phone)
    from public.wedding_treasurer_payout_profiles p
    where p.wedding_id=p_wedding_id and (
      p.user_id=auth.uid() or exists(select 1 from public.weddings w
        where w.id=p.wedding_id and w.client_owner_id=auth.uid())
    ));
end; $$;

create or replace function public.save_wedding_treasurer_payout_profile(
  p_wedding_id uuid,p_full_name text,p_mpesa_phone text,p_confirmed boolean
) returns jsonb language plpgsql security definer set search_path='' set row_security=off as $$
declare v_name text:=btrim(coalesce(p_full_name,'')); v_phone text;
begin
  if auth.uid() is null or p_confirmed is distinct from true or not exists(
    select 1 from public.weddings w where w.id=p_wedding_id and (
      w.client_owner_id=auth.uid() or exists(select 1 from public.wedding_team_members m
        where m.wedding_id=w.id and m.user_id=auth.uid() and m.role='treasurer'
          and m.revoked_at is null and (m.expires_at is null or m.expires_at>now()))
    )
  ) then raise exception 'Wedding owner or Treasurer access required.'; end if;
  if coalesce(p_mpesa_phone,'') !~ '^[+]?[0-9][0-9 ()-]{6,22}$' then
    raise exception 'Enter the Treasurer name and a valid Kenyan M-Pesa number.';
  end if;
  v_phone:=regexp_replace(coalesce(p_mpesa_phone,''),'[^0-9]','','g');
  if v_phone ~ '^0[17][0-9]{8}$' then v_phone:='254'||substr(v_phone,2); end if;
  if length(v_name) not between 2 and 120 or v_phone !~ '^254[17][0-9]{8}$' then
    raise exception 'Enter the Treasurer name and a valid Kenyan M-Pesa number.';
  end if;
  perform public.simple_payout_lock(p_wedding_id);
  if exists(select 1 from public.simple_payout_requests r where r.wedding_id=p_wedding_id
    and r.partner_slot=3 and public.simple_payout_state(r.id) not in ('paid','cancelled')) then
    raise exception 'Treasurer details cannot change while a payout request is active. Resolve or cancel it first.';
  end if;
  insert into public.wedding_treasurer_payout_profiles(wedding_id,user_id,full_name,mpesa_phone,updated_at)
    values(p_wedding_id,auth.uid(),v_name,v_phone,clock_timestamp())
    on conflict(wedding_id) do update set user_id=excluded.user_id,full_name=excluded.full_name,
      mpesa_phone=excluded.mpesa_phone,updated_at=clock_timestamp();
  return jsonb_build_object('full_name',v_name,'mpesa_phone',v_phone);
end; $$;

-- A profile saved by the couple is a valid Treasurer destination, without granting
-- any committee access to that phone-number owner.
do $$
declare v text; old text; new text;
begin
  select pg_get_functiondef('public.simple_payout_capture_recipient()'::regprocedure) into v;
  v:=replace(v,chr(13),'');
  old := $old$from public.wedding_treasurer_payout_profiles p
      join public.wedding_team_members m on m.wedding_id=p.wedding_id and m.user_id=p.user_id
        and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())
      where p.wedding_id=new.wedding_id for share of p$old$;
  new := $new$from public.wedding_treasurer_payout_profiles p
      join public.weddings w on w.id=p.wedding_id and (w.client_owner_id=p.user_id or exists(
        select 1 from public.wedding_team_members m where m.wedding_id=p.wedding_id and m.user_id=p.user_id
          and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())))
      where p.wedding_id=new.wedding_id for share of p$new$;
  if strpos(v,old)=0 then raise exception 'Could not identify Treasurer lookup in payout trigger.'; end if;
  execute replace(v,old,new);

  select pg_get_functiondef('public.simple_payout_submit(uuid,uuid,bigint,integer,boolean,bigint,bigint)'::regprocedure) into v;
  v:=replace(v,chr(13),'');
  old := $old$from public.wedding_treasurer_payout_profiles p
      join public.wedding_team_members m on m.wedding_id=p.wedding_id and m.user_id=p.user_id
        and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())
      where p.wedding_id=p_wedding for share of p$old$;
  new := $new$from public.wedding_treasurer_payout_profiles p
      join public.weddings w on w.id=p.wedding_id and (w.client_owner_id=p.user_id or exists(
        select 1 from public.wedding_team_members m where m.wedding_id=p.wedding_id and m.user_id=p.user_id
          and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())))
      where p.wedding_id=p_wedding for share of p$new$;
  if strpos(v,old)=0 then raise exception 'Could not identify Treasurer lookup in payout request.'; end if;
  v:=replace(v,old,new);
  v:=replace(v,'Ask the Treasurer to accept the invite and save their number first.','Save the Treasurer name and number in Payouts & balances first.');
  execute v;

  select pg_get_functiondef('public.simple_payout_submit(uuid,uuid,bigint,integer,boolean,bigint,bigint,text)'::regprocedure) into v;
  v:=replace(v,chr(13),'');
  old := $old$from public.wedding_treasurer_payout_profiles p
      join public.wedding_team_members m on m.wedding_id=p.wedding_id and m.user_id=p.user_id
        and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())
      where p.wedding_id=p_wedding$old$;
  new := $new$from public.wedding_treasurer_payout_profiles p
      join public.weddings w on w.id=p.wedding_id and (w.client_owner_id=p.user_id or exists(
        select 1 from public.wedding_team_members m where m.wedding_id=p.wedding_id and m.user_id=p.user_id
          and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())))
      where p.wedding_id=p_wedding$new$;
  if strpos(v,old)=0 then raise exception 'Could not identify Treasurer hash lookup in payout request.'; end if;
  execute replace(v,old,new);

  select pg_get_functiondef('public.simple_payout_status(uuid)'::regprocedure) into v;
  v:=replace(v,chr(13),'');
  old := $old$from public.wedding_treasurer_payout_profiles p join public.wedding_team_members m on m.wedding_id=p.wedding_id
          and m.user_id=p.user_id and m.role='treasurer' and m.revoked_at is null
          and (m.expires_at is null or m.expires_at>now()) where p.wedding_id=w.id$old$;
  new := $new$from public.wedding_treasurer_payout_profiles p where p.wedding_id=w.id and (p.user_id=w.client_owner_id or exists(
          select 1 from public.wedding_team_members m where m.wedding_id=p.wedding_id and m.user_id=p.user_id
            and m.role='treasurer' and m.revoked_at is null and (m.expires_at is null or m.expires_at>now())))$new$;
  if strpos(v,old)=0 then raise exception 'Could not identify Treasurer status lookup.'; end if;
  execute replace(v,old,new);
end $$;

grant execute on function public.get_wedding_treasurer_payout_profile(uuid) to authenticated;
grant execute on function public.save_wedding_treasurer_payout_profile(uuid,text,text,boolean) to authenticated;
