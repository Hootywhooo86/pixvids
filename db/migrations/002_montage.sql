-- AI Montage Studio. See docs/MONTAGE.md.
create table tracks (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  title text not null, artist text not null default '', genre text not null default '', moods text[] not null default '{}',
  original_filename text not null, bytes bigint not null, received_bytes bigint not null default 0,
  status text not null default 'uploading' check (status in ('uploading', 'preparing', 'ready', 'rejected')), error text,
  duration_s double precision, analysis jsonb,             -- measured: bpm, beats, bars, energy, sections
  -- What the creator states about their rights. Nothing is assumed from a file being available.
  licence text check (licence in ('own_work', 'licensed', 'royalty_free', 'creative_commons', 'public_domain')),
  licence_details text not null default '',                -- the licence, order number or link that proves it
  restrictions text not null default '',
  platforms text[] not null default '{}',                  -- empty means none
  commercial boolean not null default false,
  expires_on text check (expires_on ~ '^\d{4}-\d{2}-\d{2}$'), rights_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint confirmed_means_stated check (rights_confirmed_at is null or (licence is not null and length(trim(licence_details)) > 0))
);
create table montages (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  title text not null, brief jsonb not null,
  status text not null default 'draft' check (status in ('draft', 'queued', 'running', 'done', 'failed', 'cancelled')),
  stage text not null default '', error text, notes jsonb not null default '[]', stats jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table montage_videos (
  creator_id uuid not null references creators on delete cascade,
  montage_id uuid not null references montages on delete cascade,
  video_id uuid not null references videos on delete cascade,
  position int not null, primary key (montage_id, video_id)
);
create table footage (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  video_id uuid not null references videos on delete cascade,
  version text not null, segments jsonb not null, quality jsonb not null,
  created_at timestamptz not null default now(), unique (video_id, version)
);
create table montage_versions (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references creators on delete cascade,
  montage_id uuid not null references montages on delete cascade,
  label text not null, structure text not null,
  proposed jsonb not null, timeline jsonb not null, explanation jsonb not null, versions jsonb not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create function keep_proposal() returns trigger language plpgsql as $$
begin
  if new.proposed is distinct from old.proposed or new.explanation is distinct from old.explanation then raise exception 'a proposal is a record and cannot change'; end if;
  return new;
end $$;
create trigger proposal_is_a_record before update on montage_versions for each row execute function keep_proposal();

alter table exports add column version_id uuid references montage_versions on delete cascade;
alter table exports add constraint one_subject check (num_nonnulls(clip_id, version_id) <= 1);
alter table feedback_events add column version_id uuid references montage_versions on delete cascade;
alter table feedback_events drop constraint feedback_events_type_check;
alter table feedback_events add constraint feedback_events_type_check check (type in ('moment.selected', 'moment.rejected', 'moment.cleared', 'clip.bounds_changed',
  'clip.captions_changed', 'clip.edit_changed', 'clip.exported', 'clip.discarded', 'dna.corrected', 'montage.exported'));

do $$
declare t text;
begin
  foreach t in array array['tracks', 'montages', 'montage_videos', 'footage', 'montage_versions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy own_rows on %I to pixvids_creator using (creator_id = current_creator()) with check (creator_id = current_creator())', t);
    execute format('grant select, insert, update, delete on %I to pixvids_creator', t);
    execute format('create index on %I (creator_id)', t);
  end loop;
end $$;
