alter table public.referral_accounts
  add column facilitator_full_name text,
  add column mpesa_number text;

alter table public.referral_accounts
  add constraint referral_accounts_facilitator_full_name_check
    check (facilitator_full_name is null or length(btrim(facilitator_full_name)) between 1 and 120),
  add constraint referral_accounts_mpesa_number_check
    check (mpesa_number is null or mpesa_number ~ '^[0-9]{8,15}$');

comment on column public.referral_accounts.facilitator_full_name is
  'Facilitator-provided full name for their private facilitator dashboard profile.';
comment on column public.referral_accounts.mpesa_number is
  'Facilitator-provided normalized M-Pesa contact number; never exposed publicly.';
