-- Authenticated, deduplicated organic listing metrics. No analytics feature is enabled here.
begin;
create table business_private.listing_events(
 actor_id uuid not null references auth.users(id) on delete cascade,
 opportunity_id uuid not null references public.opportunities_items(id) on delete cascade,
 company_id uuid not null references public.opportunities_companies(id) on delete cascade,
 event_type text not null check(event_type in ('impression','open')),
 event_day date not null, request_id uuid not null, created_at timestamptz not null default now(),
 primary key(actor_id,opportunity_id,event_type,event_day),unique(actor_id,request_id)
);
create index listing_events_company_period on business_private.listing_events(company_id,created_at,opportunity_id);
create index listing_events_expiry on business_private.listing_events(created_at);
create table business_private.listing_rate_limits(actor_id uuid not null references auth.users(id) on delete cascade,minute_bucket timestamptz not null,hits integer not null,primary key(actor_id,minute_bucket));
alter table business_private.listing_events enable row level security;
alter table business_private.listing_rate_limits enable row level security;
revoke all on business_private.listing_events,business_private.listing_rate_limits from public,anon,authenticated,service_role;

create function business_private.record_listing_event(listing uuid,event text,request_key uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare u uuid:=business_private.require_actor();item public.opportunities_items%rowtype;hits integer;added integer;
begin
 if event not in ('impression','open') or event is null or request_key is null then raise exception 'BUSINESS_INVALID_INPUT';end if;
 -- Staff and organization accounts are not student traffic, even in a visual student preview.
 if exists(select 1 from public.user_roles where user_id=u and role='ADMIN')
   or exists(select 1 from public.opportunities_business_accounts where user_id=u) then return false;end if;
 if not coalesce((select (data->>'enabled')::boolean from public.opportunities_settings where id),false) then return false;end if;
 select * into item from public.opportunities_items where id=listing;
 if item.id is null or item.status<>'approved' or (item.deadline is not null and item.deadline<(now() at time zone 'Europe/Kyiv')::date)
  or not exists(select 1 from public.opportunities_companies where id=item.company_id and status='approved')
  or public.xelay_opportunities_company_role(item.company_id) is not null then return false;end if;
 perform pg_advisory_xact_lock(hashtextextended('listing:'||u::text,0));
 -- Idempotent browser retry: no new row or counter increment after a successful event.
 if exists(select 1 from business_private.listing_events where actor_id=u and
  (request_id=request_key or (opportunity_id=listing and event_type=event and event_day=(now() at time zone 'Europe/Kyiv')::date))) then return false;end if;
 insert into business_private.listing_rate_limits(actor_id,minute_bucket,hits) values(u,date_trunc('minute',now()),1)
 on conflict(actor_id,minute_bucket) do update set hits=listing_rate_limits.hits+1 returning listing_rate_limits.hits into hits;
 if hits>120 or (select count(*) from business_private.listing_events where actor_id=u and event_day=(now() at time zone 'Europe/Kyiv')::date)>=800 then return false;end if;
 insert into business_private.listing_events(actor_id,opportunity_id,company_id,event_type,event_day,request_id)
 values(u,listing,item.company_id,event,(now() at time zone 'Europe/Kyiv')::date,request_key) on conflict do nothing;
 get diagnostics added=row_count;
 -- Active users also clean their own old records; scheduled service cleanup covers inactive ones.
 delete from business_private.listing_events where actor_id=u and created_at<now()-interval '90 days';
 delete from business_private.listing_rate_limits where actor_id=u and minute_bucket<now()-interval '1 day';
 return added=1;
end $$;

create function business_private.listing_metrics(company uuid,days integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=business_private.require_actor();result jsonb;cutoff timestamptz;
begin
 if days is null or days not in(7,30,90) then raise exception 'BUSINESS_INVALID_INPUT';end if;
 if not public.xelay_opportunities_is_admin() and coalesce(public.xelay_opportunities_company_role(company),'') not in ('owner','editor') then raise exception 'BUSINESS_FORBIDDEN';end if;
 if not exists(select 1 from public.opportunities_companies where id=company) then raise exception 'BUSINESS_FORBIDDEN';end if;
 cutoff:=now()-make_interval(days=>days);
 with traffic as (
  select opportunity_id,count(*) filter(where event_type='impression') impressions,count(*) filter(where event_type='open') opens,count(distinct actor_id) visitors
  from business_private.listing_events where company_id=company and created_at>=cutoff group by opportunity_id
 ), applications as (
  -- The browser cannot emit an application count: the source is the actual submitted application.
  select opportunity_id,count(*) amount from public.opportunities_applications where company_id=company and created_at>=cutoff group by opportunity_id
 ) select jsonb_build_object('companyId',company,'days',days,'generatedAt',now(),
 'totals',jsonb_build_object('impressions',coalesce(sum(t.impressions),0),'opens',coalesce(sum(t.opens),0),
 'visitors',(select count(distinct actor_id) from business_private.listing_events where company_id=company and created_at>=cutoff),
 'applications',coalesce(sum(a.amount),0)),
 'offers',coalesce(jsonb_agg(jsonb_build_object('opportunityId',i.id,'impressions',coalesce(t.impressions,0),'opens',coalesce(t.opens,0),'visitors',coalesce(t.visitors,0),'applications',coalesce(a.amount,0)) order by i.created_at desc),'[]'::jsonb))
 into result from public.opportunities_items i left join traffic t on t.opportunity_id=i.id left join applications a on a.opportunity_id=i.id where i.company_id=company;
 return result;
end $$;

create function business_private.prune_listing_metrics() returns void language sql security definer set search_path='' as $$
 delete from business_private.listing_events where created_at<now()-interval '90 days';
 delete from business_private.listing_rate_limits where minute_bucket<now()-interval '1 day';
$$;
revoke all on function business_private.record_listing_event(uuid,text,uuid),business_private.listing_metrics(uuid,integer),business_private.prune_listing_metrics() from public,anon,authenticated,service_role;
grant execute on function business_private.record_listing_event(uuid,text,uuid),business_private.listing_metrics(uuid,integer) to authenticated;
grant execute on function business_private.prune_listing_metrics() to service_role;
create function public.xelay_business_listing_event(p_opportunity_id uuid,p_type text,p_request_id uuid) returns boolean language sql security invoker set search_path='' as $$select business_private.record_listing_event(p_opportunity_id,p_type,p_request_id)$$;
create function public.xelay_business_listing_metrics(p_company_id uuid,p_days integer default 30) returns jsonb language sql security invoker set search_path='' as $$select business_private.listing_metrics(p_company_id,p_days)$$;
revoke all on function public.xelay_business_listing_event(uuid,text,uuid),public.xelay_business_listing_metrics(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.xelay_business_listing_event(uuid,text,uuid),public.xelay_business_listing_metrics(uuid,integer) to authenticated;
commit;
