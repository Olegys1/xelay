-- Add MP4 without changing ownership, MFA, quota or read policies.
begin;
do $migration$
declare signature text; definition text; updated text;
begin
 foreach signature in array array['public.xelay_news_file_mime(text)','public.xelay_news_attachments_valid(jsonb)','public.xelay_can_upload_news_file(text)'] loop
  definition := pg_get_functiondef(signature::regprocedure);
  if signature = 'public.xelay_news_file_mime(text)' then
   updated := replace(definition, 'when ''zip'' then ''application/zip''', 'when ''mp4'' then ''video/mp4'' when ''zip'' then ''application/zip''');
  else
   updated := replace(definition, '|csv|zip)$', '|csv|zip|mp4)$');
  end if;
  if updated = definition then raise exception 'Unexpected validator definition: %', signature; end if;
  execute updated;
 end loop;
end;
$migration$;
update storage.buckets set allowed_mime_types=array_append(allowed_mime_types,'video/mp4')
 where id='xelay-news-files' and not ('video/mp4'=any(allowed_mime_types));
commit;
