-- The assistant-files bucket also accepts pictures (the app shrinks them to JPEG before upload).
update storage.buckets set allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp'] where id = 'assistant-files';
