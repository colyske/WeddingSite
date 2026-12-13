-- A facilitator may load and save only their own recipient details, regardless of platform role.
create or replace function public.facilitator_own_payout_profile(
  p_full_name text default null,
  p_mpesa_number text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_name text;
  v_phone text;
begin
  if v_user is null then raise exception 'Referral authentication required.'; end if;
  if p_full_name is null and p_mpesa_number is null then
    select a.facilitator_full_name, a.mpesa_number into v_name, v_phone
      from public.referral_accounts a where a.user_id = v_user;
  else
    if p_full_name is null or length(btrim(p_full_name)) not between 2 and 120
      or p_mpesa_number is null or p_mpesa_number !~ '^254[17][0-9]{8}$' then
      raise exception 'Invalid facilitator payout profile.';
    end if;
    update public.referral_accounts a
       set facilitator_full_name = btrim(p_full_name), mpesa_number = p_mpesa_number
       where a.user_id = v_user
       returning a.facilitator_full_name, a.mpesa_number into v_name, v_phone;
  end if;
  if not found then return null; end if;
  return jsonb_build_object('fullName', coalesce(v_name,''), 'mpesaNumber', coalesce(v_phone,''));
end;
$$;
revoke all on function public.facilitator_own_payout_profile(text,text) from public, anon, service_role;
grant execute on function public.facilitator_own_payout_profile(text,text) to authenticated;
