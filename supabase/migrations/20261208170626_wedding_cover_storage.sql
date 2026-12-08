-- Store one optimized, public cover photo for each wedding.
-- Uploads are made by the authenticated WeddingSite API with the service role;
-- no anon/authenticated write policies are granted on storage.objects.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wedding-covers', 'wedding-covers', true, 2097152, array['image/webp']::text[])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
