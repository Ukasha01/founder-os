-- Private storage for files sent to the assistant (PDF, up to 8 MB). Each user can only touch their own folder (<user id>/...).
-- Files are deleted after 7 days by the reminder cron job.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('assistant-files', 'assistant-files', false, 8388608, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 8388608, allowed_mime_types = array['application/pdf'];
create policy assistant_files_select_own on storage.objects for select to authenticated using (bucket_id = 'assistant-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy assistant_files_insert_own on storage.objects for insert to authenticated with check (bucket_id = 'assistant-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy assistant_files_delete_own on storage.objects for delete to authenticated using (bucket_id = 'assistant-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
