-- Saved ECGs, their private files, and practice answers.
-- Every row belongs to one account. Row level security is the only thing standing
-- between accounts, so tests/access.test.ts checks these rules on a real Postgres.

create table public.ecgs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  kind text not null check (kind in ('recording', 'digitized', 'import')),
  -- 500 samples of lead II in microvolts, enough to draw the list without opening each file.
  preview smallint[] not null check (cardinality(preview) = 500),
  heart_rate real check (heart_rate between 0 and 400),
  -- Interval markers moved by hand: {"p", "on", "off", "t"}.
  marks jsonb check (marks is null or (jsonb_typeof(marks) = 'object' and pg_column_size(marks) < 1000)),
  has_photo boolean not null default false,
  created_at timestamptz not null default now()
);
create index ecgs_user_created on public.ecgs (user_id, created_at desc);

create table public.practice_answers (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  record integer not null check (record > 0),
  answer smallint not null check (answer between 0 and 4),
  answered_at timestamptz not null default now(),
  primary key (user_id, record)
);

alter table public.ecgs enable row level security;
alter table public.practice_answers enable row level security;

revoke all on public.ecgs, public.practice_answers from anon, authenticated;
grant select, insert, delete on public.ecgs to authenticated;
grant update (title, marks) on public.ecgs to authenticated;
grant select, insert, delete on public.practice_answers to authenticated;

create policy "Read own ECGs" on public.ecgs for select to authenticated using ((select auth.uid()) = user_id);
create policy "Add own ECGs" on public.ecgs for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Change own ECGs" on public.ecgs for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Delete own ECGs" on public.ecgs for delete to authenticated using ((select auth.uid()) = user_id);

create policy "Read own answers" on public.practice_answers for select to authenticated using ((select auth.uid()) = user_id);
create policy "Add own answers" on public.practice_answers for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Delete own answers" on public.practice_answers for delete to authenticated using ((select auth.uid()) = user_id);

-- Files live at <account id>/<ecg id>.bin, .jpg and .json in a private bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ecgs', 'ecgs', false, 8388608, array['application/octet-stream', 'image/jpeg', 'application/json']);

create policy "Read own ECG files" on storage.objects for select to authenticated
  using (bucket_id = 'ecgs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Add own ECG files" on storage.objects for insert to authenticated
  with check (bucket_id = 'ecgs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Delete own ECG files" on storage.objects for delete to authenticated
  using (bucket_id = 'ecgs' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Lets a signed-in person erase their own account. Rows above go with it; the site removes the files first.
create function public.delete_my_account() returns void
language sql security definer set search_path = ''
as $$ delete from auth.users where id = (select auth.uid()) $$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
