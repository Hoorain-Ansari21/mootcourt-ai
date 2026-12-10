-- =====================================================================
-- MootCourt AI — database schema
-- Run this whole file once in Supabase: Dashboard → SQL Editor → New query
-- =====================================================================

create extension if not exists vector;

-- ---------------------------------------------------------------------
-- 1. SHARED LAW LIBRARY (same for every user, read-only for users)
--    One row = one section of an Act ("structure-aware chunking").
-- ---------------------------------------------------------------------
create table if not exists public.law_sections (
  id          bigserial primary key,
  act         text not null,            -- 'PPC' | 'CrPC' | 'QSO'
  section_no  text not null,            -- '379', '337-A', '38'
  title       text not null,
  content     text not null,
  source      text not null default 'study-summary', -- or 'official'
  embedding   vector(768),
  fts         tsvector generated always as
                (to_tsvector('english', act || ' ' || section_no || ' ' || title || ' ' || content)) stored,
  unique (act, section_no)
);

create index if not exists law_sections_embedding_idx
  on public.law_sections using hnsw (embedding vector_cosine_ops);
create index if not exists law_sections_fts_idx
  on public.law_sections using gin (fts);

-- ---------------------------------------------------------------------
-- 2. PER-USER DATA (every row carries user_id, protected by RLS)
-- ---------------------------------------------------------------------
create table if not exists public.cases (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null,
  raw_text    text not null,
  brief       jsonb,                    -- written by the Case Clerk agent
  brief_trace jsonb not null default '[]'::jsonb, -- the clerk's tool calls
  status     text not null default 'processing'
              check (status in ('processing', 'ready', 'failed')),
  created_at  timestamptz not null default now()
);

create table if not exists public.case_chunks (
  id           bigserial primary key,
  case_id      uuid not null references public.cases (id) on delete cascade,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  chunk_index  int not null,
  content      text not null,
  embedding    vector(768),
  fts          tsvector generated always as (to_tsvector('english', content)) stored
);
create index if not exists case_chunks_case_idx on public.case_chunks (case_id);
create index if not exists case_chunks_fts_idx on public.case_chunks using gin (fts);

create table if not exists public.trials (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  case_id     uuid not null references public.cases (id) on delete cascade,
  user_side   text not null check (user_side in ('defense', 'prosecution')),
  phase       text not null default 'opening'
              check (phase in ('opening', 'arguments', 'closing', 'completed')),
  round       int not null default 0,
  verdict     jsonb,                    -- written by the Judge agent's save_verdict tool
  score       int,                      -- 0..100
  created_at  timestamptz not null default now()
);
create index if not exists trials_user_idx on public.trials (user_id, created_at desc);

create table if not exists public.messages (
  id          bigserial primary key,
  trial_id    uuid not null references public.trials (id) on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  role        text not null check (role in ('user', 'judge', 'opposing', 'clerk', 'system')),
  phase       text not null,
  content     text not null,
  sources     jsonb not null default '[]'::jsonb,   -- retrieved law/case chunks shown as citations
  tool_trace  jsonb not null default '[]'::jsonb,   -- which tools the agent called
  created_at  timestamptz not null default now()
);
create index if not exists messages_trial_idx on public.messages (trial_id, id);

create table if not exists public.objections (
  id             bigserial primary key,
  trial_id       uuid not null references public.trials (id) on delete cascade,
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  raised_by      text not null check (raised_by in ('opposing', 'user')),
  ground         text not null,
  reason         text not null,
  ruling         text check (ruling in ('sustained', 'overruled')),
  ruling_reason  text,
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY — each user only ever sees their own rows.
--    The app talks to the DB *as the logged-in user*, so even a bug in
--    the server code cannot leak another user's cases.
-- ---------------------------------------------------------------------
alter table public.law_sections enable row level security;
alter table public.cases        enable row level security;
alter table public.case_chunks  enable row level security;
alter table public.trials       enable row level security;
alter table public.messages     enable row level security;
alter table public.objections   enable row level security;

drop policy if exists "law is readable by signed-in users" on public.law_sections;
create policy "law is readable by signed-in users"
  on public.law_sections for select to authenticated using (true);

do $$
declare t text;
begin
  foreach t in array array['cases', 'case_chunks', 'trials', 'messages', 'objections'] loop
    execute format('drop policy if exists "own rows only" on public.%I', t);
    execute format(
      'create policy "own rows only" on public.%I for all to authenticated
         using (user_id = (select auth.uid()))
         with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 4. HYBRID SEARCH (vector + keyword, merged with Reciprocal Rank Fusion)
--    SECURITY INVOKER (the default) means RLS still applies inside.
-- ---------------------------------------------------------------------
create or replace function public.match_law_sections(
  query_embedding vector(768),
  query_text      text,
  match_count     int  default 4,
  act_filter      text default null
)
returns table (
  id bigint, act text, section_no text, title text, content text, source text,
  similarity float, score float
)
language sql stable
as $$
  with semantic as (
    select l.id, row_number() over (order by l.embedding <=> query_embedding) as rnk
    from public.law_sections l
    where l.embedding is not null and (act_filter is null or l.act = act_filter)
    order by l.embedding <=> query_embedding
    limit match_count * 3
  ),
  keyword as (
    select l.id,
           row_number() over (order by ts_rank_cd(l.fts, websearch_to_tsquery('english', query_text)) desc) as rnk
    from public.law_sections l
    where l.fts @@ websearch_to_tsquery('english', query_text)
      and (act_filter is null or l.act = act_filter)
    order by ts_rank_cd(l.fts, websearch_to_tsquery('english', query_text)) desc
    limit match_count * 3
  )
  select l.id, l.act, l.section_no, l.title, l.content, l.source,
         1 - (l.embedding <=> query_embedding) as similarity,
         coalesce(1.0 / (60 + s.rnk), 0) + coalesce(1.0 / (60 + k.rnk), 0) as score
  from semantic s
  full outer join keyword k on s.id = k.id
  join public.law_sections l on l.id = coalesce(s.id, k.id)
  order by score desc
  limit match_count;
$$;

create or replace function public.match_case_chunks(
  query_embedding vector(768),
  query_text      text,
  p_case_id       uuid,
  match_count     int default 4
)
returns table (id bigint, chunk_index int, content text, similarity float, score float)
language sql stable
as $$
  with semantic as (
    select c.id, row_number() over (order by c.embedding <=> query_embedding) as rnk
    from public.case_chunks c
    where c.case_id = p_case_id and c.embedding is not null
    order by c.embedding <=> query_embedding
    limit match_count * 3
  ),
  keyword as (
    select c.id,
           row_number() over (order by ts_rank_cd(c.fts, websearch_to_tsquery('english', query_text)) desc) as rnk
    from public.case_chunks c
    where c.case_id = p_case_id
      and c.fts @@ websearch_to_tsquery('english', query_text)
    order by ts_rank_cd(c.fts, websearch_to_tsquery('english', query_text)) desc
    limit match_count * 3
  )
  select c.id, c.chunk_index, c.content,
         1 - (c.embedding <=> query_embedding) as similarity,
         coalesce(1.0 / (60 + s.rnk), 0) + coalesce(1.0 / (60 + k.rnk), 0) as score
  from semantic s
  full outer join keyword k on s.id = k.id
  join public.case_chunks c on c.id = coalesce(s.id, k.id)
  order by score desc
  limit match_count;
$$;

-- ---------------------------------------------------------------------
-- 5. PERMISSIONS (grants)
--    Since 2026, new Supabase projects no longer give the API roles
--    access to new tables automatically. Without these lines every
--    query fails with "permission denied for table ...".
--    Grants decide WHICH tables a role may touch; the RLS policies above
--    still decide WHICH ROWS it sees.
-- ---------------------------------------------------------------------
grant usage on schema public to authenticated, service_role;

-- Signed-in users: the law library is read-only
grant select on public.law_sections to authenticated;

-- Signed-in users: their own cases, trials, messages and objections
grant select, insert, update, delete
  on public.cases, public.case_chunks, public.trials, public.messages, public.objections
  to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- The seed scripts (secret key) need full access to load the law library
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
