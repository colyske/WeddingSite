-- Attribute the stored signup referral at first publication, without asking a couple to opt in.
-- Retain the old create signature for cached clients and in-flight draft replays.
create or replace function public.referral_create_wedding(
  p_slug text,p_couple_names text,p_wedding_date date,p_location text,p_currency text,
  p_capacity integer,p_palette text[],p_venues jsonb,p_intent_id uuid,
  p_decision text,p_revision uuid,p_terms_version text
) returns uuid language plpgsql security definer set search_path='' set row_security=off as $$
begin
  if auth.uid() is null then raise exception 'Referral authentication required.'; end if;
  perform 1 from public.profiles where id=auth.uid() for update;
  return public.create_wedding_with_venues(p_slug,p_couple_names,p_wedding_date,p_location,
    p_currency,p_capacity,p_palette,p_venues);
end $$;

create or replace function public.referral_record_first_publication() returns trigger
language plpgsql security definer set search_path='' set row_security=off as $$
declare
  i public.referral_intents;
  r public.referral_accounts;
  p public.referral_policy;
  revision_to_record uuid;
  terms_to_record text;
  eligible_to_record boolean;
begin
  if new.first_published_at is null or old.first_published_at is not null then return new; end if;
  perform 1 from public.profiles where id=new.client_owner_id for update;
  if exists(select 1 from public.weddings where client_owner_id=new.client_owner_id
      and id<>new.id and first_published_at is not null) then
    update public.referral_intents set state='expired',consumed_at=clock_timestamp()
      where creator_id=new.client_owner_id and state in ('pending','accepted');
    return new;
  end if;

  select * into i from public.referral_intents where creator_id=new.client_owner_id
    and state in ('pending','accepted') order by captured_at, id limit 1 for update;
  if not found then return new; end if;

  select * into r from public.referral_accounts where user_id=i.referrer_id for share;
  if not coalesce(r.opted_in,false) or r.user_id=new.client_owner_id or
    exists(select 1 from public.wedding_memberships where wedding_id=new.id
      and user_id=i.referrer_id and role='client') then
    update public.referral_intents set state='expired',consumed_at=clock_timestamp() where id=i.id;
    return new;
  end if;

  if i.state='pending' then
    select * into p from public.referral_policy where singleton for share;
    if not found then
      update public.referral_intents set state='expired',consumed_at=clock_timestamp() where id=i.id;
      return new;
    end if;
    revision_to_record := p.revision;
    terms_to_record := p.terms_version;
    eligible_to_record := i.eligible and p.first_effective_at is not null and
      i.captured_at >= greatest(p.feature_shipped_at,p.first_effective_at);
  else
    revision_to_record := i.disclosed_revision;
    terms_to_record := i.disclosed_terms_version;
    eligible_to_record := i.eligible;
  end if;

  insert into public.referral_attributions(wedding_id,referrer_id,creator_id,intent_id,
    disclosed_revision,terms_version,eligible)
    values(new.id,r.user_id,new.client_owner_id,i.id,revision_to_record,terms_to_record,eligible_to_record);
  update public.referral_intents set state='consumed',consumed_at=clock_timestamp(),
    disclosed_revision=revision_to_record,disclosed_terms_version=terms_to_record,eligible=eligible_to_record
    where id=i.id;
  return new;
end $$;
