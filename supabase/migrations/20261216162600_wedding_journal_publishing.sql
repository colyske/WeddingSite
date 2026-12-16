create table public.wedding_journal_articles (
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 100),
  topic_key text not null unique,
  publish_day date not null unique,
  article jsonb not null check (jsonb_typeof(article) = 'object'),
  created_at timestamptz not null default now()
);

alter table public.wedding_journal_articles enable row level security;
revoke all on public.wedding_journal_articles from anon, authenticated;
grant select, insert on public.wedding_journal_articles to service_role;
