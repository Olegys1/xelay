-- Local preparation only. The business preview gates its new controls until this is deployed.
-- Reuses the authenticated, audited command path, its lock and existing row visibility.
begin;
do $migration$
declare
  definition text;
  review_start integer;
  review_end integer;
  review_block text;
  next_review text;
  review_marker constant text := 'when ''opportunity.review'' then';
  review_end_marker constant text := 'when ''saved.toggle'',''hidden.toggle'' then';
  review_update constant text := '''status'',v_status,''reviewNote'',v_note,''revision'',revision+1) where id=v_id;';
  availability constant text := $availability$
when 'opportunity.availability' then
    select * into v_item from public.opportunities_items where id=v_id for update;
    if not found then raise exception 'OPPORTUNITIES_NOT_FOUND'; end if;
    if not v_admin and coalesce(public.xelay_opportunities_company_role(v_item.company_id),'') not in ('owner','editor') then
      raise exception 'OPPORTUNITIES_FORBIDDEN' using errcode='42501';
    end if;
    if coalesce((p_command->>'expectedRevision')::int,-1)<>v_item.revision then raise exception 'OPPORTUNITIES_STALE'; end if;
    v_status:=p_command->>'action';
    if v_status='pause' then
      if v_item.status<>'approved' then raise exception 'OPPORTUNITIES_AVAILABILITY_STATE'; end if;
      v_status:='paused';
    elsif v_status='resume' then
      if v_item.status<>'paused' or v_item.data->'publisherPaused' is distinct from 'true'::jsonb then
        raise exception 'OPPORTUNITIES_LISTING_NOT_RESUMABLE';
      end if;
      if not exists(select 1 from public.opportunities_companies where id=v_item.company_id and status='approved') then
        raise exception 'OPPORTUNITIES_VERIFICATION_REQUIRED';
      end if;
      if v_item.deadline is not null and v_item.deadline < (statement_timestamp() at time zone 'Europe/Kyiv')::date then
        raise exception 'OPPORTUNITIES_CLOSED';
      end if;
      v_status:='approved';
    elsif v_status='close' then
      if v_item.status not in ('approved','paused') then raise exception 'OPPORTUNITIES_AVAILABILITY_STATE'; end if;
      v_status:='closed';
    else raise exception 'OPPORTUNITIES_INVALID_INPUT'; end if;
    update public.opportunities_items set status=v_status,revision=revision+1,
      data=data||jsonb_build_object('status',v_status,'publisherPaused',v_status='paused','revision',revision+1)
      where id=v_item.id;
  $availability$;
begin
  definition:=pg_get_functiondef('opportunities_private.legacy_command(jsonb)'::regprocedure);
  review_start:=position(review_marker in definition);
  review_end:=position(review_end_marker in definition);
  if review_start=0 or review_end<=review_start or position('when ''opportunity.availability'' then' in definition)>0 then
    raise exception 'OPPORTUNITIES_AVAILABILITY_GUARD_DRIFT';
  end if;
  review_block:=substring(definition from review_start for review_end-review_start);
  if position(review_update in review_block)=0 then raise exception 'OPPORTUNITIES_AVAILABILITY_REVIEW_DRIFT'; end if;
  -- Moderator actions never leave a publisher-resume permission behind.
  next_review:=replace(review_block,review_update,'''status'',v_status,''reviewNote'',v_note,''publisherPaused'',false,''revision'',revision+1) where id=v_id;');
  definition:=overlay(definition placing availability||next_review from review_start for review_end-review_start);
  execute definition;
  -- opportunity.save already reconstructs data from an explicit allowlist and sets draft,
  -- so a client cannot preserve/forge publisherPaused through editing.
end $migration$;
commit;
