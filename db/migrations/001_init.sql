-- Pixvids schema. The same SQL runs on PGlite (local) and any Postgres 15+ (hosted).
--
-- Three stores that never mix:
--   PRIVATE   rows with a creator_id. Row-level security shows a creator only their own.
--   GLOBAL    knowledge_entries, component_versions, global_patterns. No creator_id anywhere.
--   OUTCOMES  A) moments (prediction)  B) feedback_events + clips (creator's choice)
--             C) performance_snapshots (what really happened). Separate tables on purpose.
--
-- NULL always means "not measured". It is never stored as 0.

do $$ begin
  if not exists (select from pg_roles where rolname = 'pixvids_creator') then create role pixvids_creator nologin; end if;
end $$;
grant pixvids_creator to current_user;

create extension if not exists vector;

-- ---------- accounts and consent ----------
create table creators (
  id uuid primary key default gen_random_uuid(),
  family_user_id uuid unique,                    -- the 128bit account; null for the local creator
  display_name text not null default '',
  created_at timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  creator_id uuid not null references creators on delete cascade,
  expires_at timestamptz not null
);
-- Append-only: the newest row per scope is the answer, the older ones are the record.
create table consents (
  id bigint generated always as identity primary key,
  creator_id uuid not null references creators on delete cascade,
  scope text not null check (scope in ('global_patterns', 'training_dataset')),
  granted boolean not null,
  policy_version text not null,
  at timestamptz not null default clock_timestamp()
);

-- ---------- versioned rules (global) ----------
create table component_versions (
  kind text not null check (kind in ('framework', 'taxonomy', 'platforms')),
  version text not null,
  body jsonb not null,
  basis text not null check (basis in ('editorial', 'measured')),
  status text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  parent_version text,
  notes text not null default '',
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  activated_by text,
  primary key (kind, version)
);
create unique index one_active_version on component_versions (kind) where status = 'active';

-- ---------- videos and evidence (private) ----------
create table videos (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  title text not null,
  original_filename text not null,
  bytes bigint not null check (bytes > 0),
  received_bytes bigint not null default 0,
  status text not null default 'uploading' check (status in ('uploading', 'preparing', 'ready', 'rejected')),
  error text,
  has_preview boolean not null default false,     -- a browser-friendly copy was needed and made
  duration_s double precision, width int, height int, fps double precision,
  video_codec text, audio_codec text,
  created_at timestamptz not null default now()
);
create index on videos (creator_id, created_at desc);
-- Frozen: a later engine can be replayed on exactly what an earlier one saw.
create table evidence_bundles (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  video_id uuid not null references videos on delete cascade,
  pipeline_version text not null,
  transcript jsonb not null, signals jsonb not null, visual jsonb not null, coverage jsonb not null,
  created_at timestamptz not null default now()
);
create index on evidence_bundles (video_id, created_at desc);
-- What the model said and what the creator corrected are separate rows; neither overwrites the other.
create table content_dna (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  video_id uuid not null references videos on delete cascade,
  source text not null check (source in ('model', 'creator')),
  categories jsonb not null,
  details jsonb not null,
  taxonomy_version text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index on content_dna (video_id, created_at desc);

-- ---------- A: predictions (private, immutable) ----------
create table analysis_runs (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  video_id uuid not null references videos on delete cascade,
  evidence_id uuid references evidence_bundles on delete cascade,
  dna_id uuid references content_dna on delete set null,
  platform text not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  stage text not null default 'queued',
  result text check (result in ('strong_moments', 'promising_only', 'no_strong_moments', 'insufficient_evidence')),
  versions jsonb not null default '{}',          -- engine, prompts, models, framework, taxonomy, platforms, knowledge
  notes jsonb not null default '[]',
  stats jsonb not null default '{}',
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index on analysis_runs (video_id, created_at desc);
create table moments (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  video_id uuid not null references videos on delete cascade,
  run_id uuid not null references analysis_runs on delete cascade,
  rank int not null,
  start_s double precision not null, end_s double precision not null check (end_s > start_s),
  verdict text not null check (verdict in ('strong', 'promising', 'not_recommended')),
  base_score real not null,                      -- the framework alone
  personal_adjustment real not null default 0,   -- what this creator's preferences added; always shown apart
  score real not null,
  confidence real not null,
  scores jsonb not null,                         -- per category: score, reason, evidence ids
  features jsonb not null,                       -- hook_type, structure, moment_type, caption_style, length
  body jsonb not null,
  created_at timestamptz not null default now()
);
create index on moments (run_id, rank);
create function keep_prediction() returns trigger language plpgsql as $$
begin raise exception 'Predictions are history: they are never rewritten'; end $$;
create trigger moments_immutable before update on moments for each row execute function keep_prediction();

-- ---------- global knowledge ----------
-- The Viral Playbook. An edit adds a version; a version a run has used is never rewritten.
create table knowledge_entries (
  id text not null,
  version int not null default 1,
  collection text not null check (collection in ('hooks', 'emotional_triggers', 'story_structures', 'humour', 'education',
    'visual_storytelling', 'editing', 'examples', 'platform_research', 'case_studies')),
  pattern_class text not null,                   -- e.g. open_loop, before_after, callback
  title text not null,
  description text not null,
  example text not null default '',              -- an illustration or a link to the reference
  annotation text not null,                      -- why it matters
  categories text[] not null default '{}',       -- content categories; empty: every category
  platforms text[] not null default '{}',        -- empty: every platform
  performance jsonb,                             -- only with a real source, see the checks below
  source_type text not null check (source_type in ('editorial', 'platform_doc', 'research', 'licensed_example', 'consented_case')),
  source_ref text not null check (length(trim(source_ref)) > 0),
  source_date date not null,
  rights text not null check (length(trim(rights)) > 0),
  evidence_quality text not null check (evidence_quality in ('untested', 'anecdotal', 'documented', 'measured')),
  confidence real not null check (confidence between 0 and 1),
  status text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  created_at timestamptz not null default now(),
  created_by text not null,
  reviewed_by text, reviewed_at timestamptz,
  embedding vector(384), embedding_model text,
  search tsvector generated always as (to_tsvector('english', title || ' ' || description || ' ' || annotation)) stored,
  primary key (id, version),
  -- No invented numbers: figures need a source that can have them, and a case study needs figures.
  constraint figures_need_a_source check (performance is null or
    (source_type <> 'editorial' and evidence_quality in ('documented', 'measured'))),
  constraint case_studies_need_figures check (collection <> 'case_studies' or performance is not null),
  constraint opinion_is_not_evidence check (source_type <> 'editorial' or evidence_quality in ('untested', 'anecdotal')),
  constraint live_means_reviewed check (status <> 'active' or reviewed_by is not null)
);
create index on knowledge_entries using gin (search);
create unique index one_active_entry on knowledge_entries (id) where status = 'active';
create table pattern_builds (
  id uuid primary key default gen_random_uuid(),
  built_at timestamptz not null default now(),
  consenting_creators int not null, min_creators int not null,
  status text not null default 'current' check (status in ('current', 'retired'))
);
-- Only cells with at least min_creators consenting creators are ever written.
create table global_patterns (
  build_id uuid not null references pattern_builds on delete cascade,
  dimension text not null, value text not null, category text not null, platform text not null,
  creators int not null, samples int not null,
  mean_outcome real not null, spread real not null,
  primary key (build_id, dimension, value, category, platform)
);
-- Which knowledge reached which run.
create table run_knowledge (
  creator_id uuid not null references creators on delete cascade,
  run_id uuid not null references analysis_runs on delete cascade,
  source text not null check (source in ('global', 'personal')),
  ref text not null,                             -- entry id@version, pattern, or preference id
  used_for text not null,
  detail text not null default '',
  primary key (run_id, source, ref, used_for)
);

-- ---------- B: the creator's choices (private) ----------
create table clips (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  video_id uuid not null references videos on delete cascade,
  moment_id uuid references moments on delete set null,
  title text not null default '',
  start_s double precision not null, end_s double precision not null check (end_s > start_s),
  edit jsonb not null default '{}',              -- captions, crop, cuts, hook text
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on clips (creator_id, created_at desc);
create table exports (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  clip_id uuid references clips on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  settings jsonb not null,
  progress real not null default 0,
  bytes bigint, error text,
  created_at timestamptz not null default now(), finished_at timestamptz
);
create table feedback_events (
  id bigint generated always as identity primary key,
  creator_id uuid not null references creators on delete cascade,
  type text not null check (type in ('moment.selected', 'moment.rejected', 'moment.cleared', 'clip.bounds_changed',
    'clip.captions_changed', 'clip.edit_changed', 'clip.exported', 'clip.discarded', 'dna.corrected')),
  video_id uuid references videos on delete cascade,
  moment_id uuid references moments on delete cascade,
  clip_id uuid references clips on delete cascade,
  payload jsonb not null default '{}',
  at timestamptz not null default clock_timestamp()
);
create index on feedback_events (creator_id, at);
create table preferences (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  kind text not null check (kind in ('explicit', 'inferred')),
  dimension text not null,
  value text not null,
  direction text not null check (direction in ('prefer', 'avoid')),
  strength real not null check (strength between 0 and 1),
  status text not null default 'active' check (status in ('active', 'dismissed')),
  evidence jsonb not null default '{}',          -- inferred: counts and videos behind it
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (creator_id, kind, dimension, value)
);

-- ---------- C: what really happened (private) ----------
create table publications (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  clip_id uuid references clips on delete set null,
  moment_id uuid references moments on delete set null,
  platform text not null,
  external_id text, url text,
  published_at timestamptz not null,
  duration_s double precision not null check (duration_s > 0),
  category text,
  followers_at_publish int,
  created_at timestamptz not null default now()
);
create index on publications (creator_id, platform, published_at);
create table performance_snapshots (
  id bigint generated always as identity primary key,
  creator_id uuid not null references creators on delete cascade,
  publication_id uuid not null references publications on delete cascade,
  captured_at timestamptz not null,
  source text not null,                          -- 'manual' or 'api:<platform>'
  views bigint check (views >= 0), avg_watch_s real check (avg_watch_s >= 0),
  completion_rate real check (completion_rate between 0 and 1), rewatch_rate real check (rewatch_rate >= 0),
  shares bigint check (shares >= 0), saves bigint check (saves >= 0), comments bigint check (comments >= 0),
  likes bigint check (likes >= 0), follows bigint check (follows >= 0),
  unique (publication_id, captured_at, source)
);

-- ---------- learning record (service only) ----------
create table evaluation_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  framework_version text not null,
  samples int not null, creators int not null,
  metrics jsonb not null
);
create table change_proposals (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null, base_version text not null, candidate_version text not null,
  evidence jsonb not null,
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'rejected')),
  decided_by text, decided_at timestamptz
);

-- ---------- isolation ----------
create function current_creator() returns uuid language sql stable as $$
  select nullif(current_setting('app.creator_id', true), '')::uuid
$$;
do $$
declare t text;
begin
  foreach t in array array['consents', 'videos', 'evidence_bundles', 'content_dna', 'analysis_runs', 'moments', 'run_knowledge',
                           'clips', 'exports', 'feedback_events', 'preferences', 'publications', 'performance_snapshots'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy own_rows on %I to pixvids_creator using (creator_id = current_creator()) with check (creator_id = current_creator())', t);
    execute format('grant select, insert, delete on %I to pixvids_creator', t);
  end loop;
  -- History is added to, never edited.
  foreach t in array array['videos', 'analysis_runs', 'clips', 'exports', 'preferences', 'publications'] loop
    execute format('grant update on %I to pixvids_creator', t);
  end loop;
  -- Consent is a record: a creator adds to it, and only deleting the account removes it.
  revoke delete on consents from pixvids_creator;
  -- Global stores: read-only, and only what is live.
  foreach t in array array['component_versions', 'knowledge_entries', 'pattern_builds', 'global_patterns'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy readable on %I for select to pixvids_creator using (%s)', t,
      case t when 'knowledge_entries' then 'status = ''active''' else 'true' end);
    execute format('grant select on %I to pixvids_creator', t);
  end loop;
end $$;
alter table creators enable row level security;
create policy own_account on creators to pixvids_creator using (id = current_creator()) with check (id = current_creator());
grant select, update on creators to pixvids_creator;
-- No grant at all on sessions, evaluation_runs, change_proposals: service only.
