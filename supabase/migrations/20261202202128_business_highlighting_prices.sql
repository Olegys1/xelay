begin;
alter table business_private.promotions drop constraint promotions_product_check;
alter table business_private.promotions add constraint promotions_product_check check(product in('bump','highlight','top','showcase','start','week','month'));

create function business_private.promotion_price(product text) returns integer
language sql immutable set search_path='' as $$
 select case product when 'bump' then 1900 when 'highlight' then 4900 when 'top' then 6900 when 'showcase' then 11900 when 'start' then 3900 when 'week' then 9900 when 'month' then 29900 end;
$$;
-- Preserve existing quoted orders. New standard orders use server-owned prices.
do $$ declare source text;before text;begin
 source:=pg_get_functiondef('business_private.promotions_before_delivery(jsonb)'::regprocedure);before:=source;
 source:=replace(source,'insert into business_private.promotions(owner_id,target_id,kind,product,starts_at,request_id)',
 'insert into business_private.promotions(owner_id,target_id,kind,product,starts_at,request_id,amount_minor,status,mode)');
 source:=replace(source,'(command->>''requestId'')::uuid) returning * into c;',
 '(command->>''requestId'')::uuid,case when command->>''customQuote''=''true'' then null else business_private.promotion_price(command->>''product'') end,case when command->>''customQuote''=''true'' then ''awaiting_quote'' else ''awaiting_payment'' end,case when (select promotion_test_mode from business_private.settings limit 1) then ''test'' else ''live'' end) returning * into c;');
 if source=before then raise exception 'Promotion create definition changed';end if;execute source;
 source:=pg_get_functiondef('public.xelay_business_promotions(jsonb)'::regprocedure);
 source:=replace(source,'p.ends_at>now()','(p.ends_at>now() or p.product=''highlight'' and p.ends_at is null)');
 source:=replace(source,'''bump'',''campaigns''','''bump'',''campaigns'',''highlight''');
 source:=replace(source,'placement in(''campaigns'',''bump'')','placement in(''campaigns'',''bump'',''highlight'')');
 execute source;
 source:=pg_get_functiondef('business_private.promotion_placement(business_private.promotions,text)'::regprocedure);
 source:=replace(source,'case placement when ''campaigns''','case placement when ''highlight'' then c.product=''highlight'' when ''campaigns''');execute source;
 source:=pg_get_functiondef('public.xelay_business_promotion_payment(uuid,text,integer,text)'::regprocedure);
 source:=replace(source,'finish:=greatest(c.starts_at,now())+make_interval(days=>days);','finish:=case when c.product=''highlight'' then null else greatest(c.starts_at,now())+make_interval(days=>days) end;');
 source:=replace(source,'p.ends_at>greatest(c.starts_at,now()) and p.starts_at<finish',
 '(coalesce(p.ends_at,''infinity''::timestamptz)>greatest(c.starts_at,now())) and p.starts_at<coalesce(finish,''infinity''::timestamptz) and ((p.product=''highlight'')=(c.product=''highlight''))');
 execute source;
end $$;

-- Closing (not pausing) ends highlighting permanently, including after reopening.
create function business_private.end_listing_highlight() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  update business_private.promotions set status='cancelled',ends_at=now(),revision=revision+1 where target_id=old.id and product='highlight' and status<>'cancelled';
  return old;
 end if;
 if new.status='closed' and old.status is distinct from new.status then
  update business_private.promotions set status='cancelled',ends_at=now(),revision=revision+1 where target_id=new.id and product='highlight' and status<>'cancelled';
 end if;
 return new;
end $$;
create trigger end_item_highlight before update of status or delete on public.opportunities_items for each row execute function business_private.end_listing_highlight();
create trigger end_event_highlight before update of status or delete on business_private.organizer_events for each row execute function business_private.end_listing_highlight();
create trigger end_tutor_highlight before delete on business_private.tutor_offers for each row execute function business_private.end_listing_highlight();

-- Keep the source title with the application, even if the listing later changes.
create function business_private.application_source_title() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 new.data:=new.data||jsonb_build_object('opportunityTitle',(select data->>'title' from public.opportunities_items where id=new.opportunity_id));
 return new;
end $$;
create trigger application_source_title before insert on public.opportunities_applications for each row execute function business_private.application_source_title();
update public.opportunities_applications a set data=a.data||jsonb_build_object('opportunityTitle',i.data->>'title') from public.opportunities_items i where i.id=a.opportunity_id and not a.data ? 'opportunityTitle';
revoke all on function business_private.promotion_price(text),business_private.end_listing_highlight(),business_private.application_source_title() from public,anon,authenticated,service_role;
commit;
