-- Fix a PL/pgSQL name collision in the one-time rejected-payout retry function.
do $$
declare definition text;
begin
  select pg_get_functiondef('public.b2c_one_bid_pilot_retry_rejected_couple(uuid)'::regprocedure)
    into definition;
  definition:=replace(definition,
    'or exists(select 1 from public.simple_payout_receipts where payout_id=t.couple_payout_id)',
    'or exists(select 1 from public.simple_payout_receipts receipt where receipt.payout_id=t.couple_payout_id)');
  if definition not like '%simple_payout_receipts receipt where receipt.payout_id=t.couple_payout_id%' then
    raise exception 'Retry function definition did not match the expected safe correction.';
  end if;
  execute definition;
end;
$$;
