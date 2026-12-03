begin;
do $$ declare source text;begin
 source:=pg_get_functiondef('business_private.promotions_before_delivery(jsonb)'::regprocedure);
 source:=replace(source,'select coalesce(jsonb_agg(t),','select coalesce(jsonb_agg(v.t),');
 execute source;
end $$;
alter function business_private.notification_can_read(text,uuid,uuid) rename to notification_can_read_before_promotions;
create function business_private.notification_can_read(p_kind text,p_source uuid,p_user uuid) returns boolean language sql stable security definer set search_path='' as $$
 select case when p_kind='promotion' then p_user=auth.uid() and exists(select 1 from business_private.promotions p where p.id=p_source and (p.owner_id=p_user or opportunities_private.is_moderator() or business_private.promotion_manage(business_private.promotion_target(p.target_id,p.kind))))
 else business_private.notification_can_read_before_promotions(p_kind,p_source,p_user) end;
$$;
create function business_private.promotion_notify() returns trigger language plpgsql security definer set search_path='' as $$
declare recipients uuid[];
begin
 if tg_op='UPDATE' and new.status=old.status then return new;end if;
 recipients:=case when new.status='awaiting_quote' then business_private.notification_admins() else array[new.owner_id] end;
 perform business_private.enqueue_business_notification(recipients,'promotion:'||new.id||':'||new.revision,'billing','promotion',new.id,
 case new.status when 'awaiting_quote' then 'Запит на просування' when 'awaiting_payment' then 'Умови просування готові' when 'active' then 'Просування активне' when 'paused' then 'Просування призупинено' else 'Просування завершено' end,
 business_private.promotion_target(new.target_id,new.kind)->>'title',jsonb_build_object('module','plans','view','promotion','entityId',new.id),new.revision::text,new.status in('awaiting_quote','awaiting_payment'),new.status='active');
 return new;
end $$;
create trigger promotion_notification after insert or update on business_private.promotions for each row execute function business_private.promotion_notify();
revoke all on function business_private.notification_can_read_before_promotions(text,uuid,uuid),business_private.notification_can_read(text,uuid,uuid),business_private.promotion_notify() from public,anon,authenticated,service_role;
commit;
