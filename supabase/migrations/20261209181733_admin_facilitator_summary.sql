create or replace function public.admin_user_facilitator_metrics(p_user_ids uuid[])
returns table (
  user_id uuid,
  facilitator_status text,
  referred_wedding_count bigint,
  facilitator_earnings jsonb
)
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $function$
begin
  perform public.require_staff('admin');

  if p_user_ids is null or cardinality(p_user_ids) > 500 then
    raise exception 'Invalid user list.';
  end if;

  return query
  with requested as (
    select distinct supplied.user_id
    from unnest(p_user_ids) as supplied(user_id)
    where supplied.user_id is not null
  ),
  accounts as (
    select ra.user_id, ra.opted_in
    from public.referral_accounts ra
    join requested r on r.user_id = ra.user_id
  ),
  attributed as (
    select a.referrer_id, a.wedding_id
    from public.referral_attributions a
    join requested r on r.user_id = a.referrer_id
  ),
  wedding_counts as (
    select a.referrer_id, count(distinct a.wedding_id)::bigint as total
    from attributed a
    group by a.referrer_id
  ),
  earnings_by_currency as (
    select a.referrer_id, b.currency::text as currency,
           sum(b.held_estimate_minor)::text as amount_minor
    from attributed a
    join public.referral_balances b on b.wedding_id = a.wedding_id
    group by a.referrer_id, b.currency
  ),
  earnings as (
    select e.referrer_id,
           jsonb_agg(jsonb_build_object(
             'currency', e.currency,
             'amount_minor', e.amount_minor
           ) order by e.currency) as balances
    from earnings_by_currency e
    group by e.referrer_id
  )
  select r.user_id,
         case
           when ac.user_id is null then 'No'
           when ac.opted_in then 'Active'
           else 'Paused'
         end,
         coalesce(wc.total, 0)::bigint,
         coalesce(e.balances, '[]'::jsonb)
  from requested r
  left join accounts ac on ac.user_id = r.user_id
  left join wedding_counts wc on wc.referrer_id = r.user_id
  left join earnings e on e.referrer_id = r.user_id;
end;
$function$;

revoke all on function public.admin_user_facilitator_metrics(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.admin_user_facilitator_metrics(uuid[]) to authenticated;
