-- Queue for the EStyle color pass. Run once in the Supabase SQL editor
-- (project region eu-central-1). The anon key may insert a pending job and may
-- read exactly one job by id. Updates stay on the service_role key.

create table if not exists public.color_jobs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'processing', 'done', 'error')),
  input_files jsonb not null default '[]'::jsonb,
  result_manifest jsonb,
  customer_email text,
  customer_name text,
  error_message text,
  constraint color_jobs_email check (
    customer_email is null
    or (
      char_length(customer_email) <= 200
      and customer_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    )
  ),
  constraint color_jobs_name check (customer_name is null or char_length(customer_name) <= 40)
);

create index if not exists color_jobs_pending_created
  on public.color_jobs (created_at)
  where status = 'pending';

alter table public.color_jobs enable row level security;

revoke all on table public.color_jobs from public, anon, authenticated;
grant insert on table public.color_jobs to anon;
-- service_role bypasses row level security, but still needs table privileges.
grant select, update on table public.color_jobs to service_role;

drop policy if exists color_jobs_anon_insert on public.color_jobs;
create policy color_jobs_anon_insert
  on public.color_jobs
  for insert
  to anon
  with check (
    status = 'pending'
    and result_manifest is null
    and error_message is null
    and created_at > now() - interval '5 minutes'
    and created_at < now() + interval '5 minutes'
    and jsonb_typeof(input_files) = 'array'
    and jsonb_array_length(input_files) between 1 and 12
    and not exists (
      select 1
      from jsonb_array_elements_text(input_files) as datei
      where datei !~ ('^inputs/' || id::text || '/[0-9]{2}\.(webp|jpg|png|mp4|webm|mov|zip)$')
    )
  );

-- One row, only when the caller already knows the id. No table select for anon.
create or replace function public.color_job(job_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select to_jsonb(j)
  from public.color_jobs j
  where job_id is not null
    and j.id = job_id;
$$;

revoke all on function public.color_job(uuid) from public, anon, authenticated;
grant execute on function public.color_job(uuid) to anon;

notify pgrst, 'reload schema';
