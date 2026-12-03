begin;
alter table business_private.urgent_replies add column commission_policy text check(commission_policy='urgent-confirmation-v1');
alter table business_private.commission_audit add column details jsonb not null default '{}'::jsonb;
create index urgent_cancel_pair_recent on business_private.bookings(tutor_id,student_id,created_at desc) where status='cancelled' and snapshot->>'commissionPolicy'='urgent-confirmation-v1';
create index commission_audit_source on business_private.commission_audit(source_id,id);
-- Prospective policy only: existing bookings and regular lessons retain their terms.
create function business_private.urgent_commission_matched() returns trigger
language plpgsql security definer set search_path='' as $$
declare b business_private.bookings%rowtype; owner uuid;
begin
 if new.status='matched' and old.status is distinct from 'matched' then
  select * into strict b from business_private.bookings where id=new.booking_id for update;
  -- Only the tutor's explicit acceptance of the new fee terms opts this reply in.
  if not exists(select 1 from business_private.urgent_replies q where q.request_id=new.id and q.tutor_id=b.tutor_id and q.status='pending' and q.commission_policy='urgent-confirmation-v1') then return new;end if;
  update business_private.bookings set snapshot=snapshot||jsonb_build_object('commissionPolicy','urgent-confirmation-v1','urgentRequestId',new.id) where id=b.id;
 end if;
 return new;
end$$;
create trigger urgent_commission_matched after update on business_private.urgent_requests for each row execute function business_private.urgent_commission_matched();

-- A student's choice reserves ten minutes for the tutor's final confirmation.
-- Set the initial state before notification triggers see the inserted booking.
create or replace function business_private.direct_lesson_state() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.status='awaiting_payment' and tg_op='INSERT' and exists(
  select 1 from business_private.urgent_requests r join business_private.urgent_replies q on q.request_id=r.id
  where r.student_id=new.student_id and r.starts_at=new.starts_at and r.status='open'
   and q.tutor_id=new.tutor_id and q.offer_id=new.offer_id and q.status='pending' and q.commission_policy='urgent-confirmation-v1'
 ) then new.status:='requested';new.hold_until:=least(clock_timestamp()+interval '10 minutes',new.starts_at);
 elsif new.status='awaiting_payment' and (tg_op='INSERT' or old.status='requested') then
  if tg_op='UPDATE' and old.snapshot->>'commissionPolicy'='urgent-confirmation-v1' and (old.starts_at<=clock_timestamp() or old.hold_until<=clock_timestamp()) then raise exception 'BUSINESS_HOLD_EXPIRED';end if;
  new.status:='confirmed';new.hold_until:=null;
 end if;
 return new;
end$$;
create function business_private.urgent_commission_confirmed() returns trigger language plpgsql security definer set search_path='' as $$
declare owner uuid;
begin
 if new.status='confirmed' and old.status='requested' and new.snapshot->>'commissionPolicy'='urgent-confirmation-v1' then
  select owner_id into owner from business_private.tutors where id=new.tutor_id;
  if auth.uid() is distinct from owner then raise exception 'BUSINESS_FORBIDDEN';end if;
  perform pg_advisory_xact_lock(hashtextextended('business:commission:'||owner::text,0));
  if new.starts_at<=clock_timestamp() or old.hold_until<=clock_timestamp() then raise exception 'BUSINESS_HOLD_EXPIRED';end if;
  insert into business_private.service_charges(kind,source_id,owner_id,student_id,base_minor,rate_bps,title)
   values('lesson',new.id,owner,new.student_id,new.price_minor,1500,coalesce(new.snapshot->>'subject','Термінове заняття')) on conflict(kind,source_id) do nothing;
  insert into business_private.commission_audit(actor_id,action,source_id) values(auth.uid(),'urgent.commission.accrued',new.id);
 end if;
 return new;
end$$;
create trigger urgent_commission_confirmed after update on business_private.bookings for each row execute function business_private.urgent_commission_confirmed();
revoke all on function business_private.urgent_commission_confirmed() from public,anon,authenticated,service_role;

alter function business_private.tutoring_command(jsonb) rename to tutoring_command_before_urgent_commission;
revoke all on function business_private.tutoring_command_before_urgent_commission(jsonb) from public,anon,authenticated,service_role;
create function business_private.tutoring_command(c jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare u uuid:=business_private.require_actor(); a text:=c->>'type'; b business_private.bookings%rowtype;
 owner uuid; target_status text; note text; i uuid; result jsonb; previous_status text;
begin
 if jsonb_typeof(c) is distinct from 'object' or octet_length(c::text)>20000 then raise exception 'BUSINESS_INVALID_INPUT';end if;
 if a='urgent.reply' then
  result:=business_private.tutoring_command_before_urgent_commission(c);
  -- The server owns the policy; omitting a client field cannot avoid commission.
  update business_private.urgent_replies set commission_policy='urgent-confirmation-v1' where id=(result->>'id')::uuid;
  return result;
 end if;
 if a not in ('booking.cancel','booking.dispute','booking.resolve') then return business_private.tutoring_command_before_urgent_commission(c);end if;
 select * into b from business_private.bookings where id=(c->>'id')::uuid for update;
 if b.snapshot->>'commissionPolicy' is distinct from 'urgent-confirmation-v1' then return business_private.tutoring_command_before_urgent_commission(c);end if;
 select owner_id into owner from business_private.tutors where id=b.tutor_id;
 if a='booking.resolve' then
  if not public.xelay_opportunities_is_admin() or auth.jwt()->>'aal' is distinct from 'aal2' then raise exception 'BUSINESS_FORBIDDEN';end if;
 else
  if u not in(owner,b.student_id) then raise exception 'BUSINESS_FORBIDDEN';end if;
 end if;
 note:=btrim(coalesce(c->>'note',''));
 if length(note) not between 5 and 1000 then raise exception 'BUSINESS_INVALID_INPUT';end if;
 if a='booking.cancel' then
  if b.starts_at<=clock_timestamp() then raise exception 'BUSINESS_CANCELLATION_CLOSED';end if;
  if b.status not in('requested','confirmed','paid') then raise exception 'BUSINESS_STATE';end if;
  target_status:='cancelled';
 elsif a='booking.dispute' then
  if b.status not in('confirmed','paid','completion_requested','completed') then raise exception 'BUSINESS_STATE';end if;
  target_status:='disputed';
 else
  if b.status<>'disputed' or coalesce(c->>'outcome','') not in('completed','cancelled') then raise exception 'BUSINESS_STATE';end if;
  target_status:=c->>'outcome';
  if target_status='completed' and b.ends_at>clock_timestamp() then raise exception 'BUSINESS_STATE';end if;
 end if;
 -- Shared with invoice creation and callbacks; no checkout lock is acquired here.
 perform pg_advisory_xact_lock(hashtextextended('business:commission:'||owner::text,0));
 if a='booking.cancel' and b.starts_at<=clock_timestamp() then raise exception 'BUSINESS_CANCELLATION_CLOSED';end if;
 select invoice_id into i from business_private.service_charges where kind='lesson' and source_id=b.id for update;
 if target_status in('disputed','cancelled') and i is not null then
  -- Retire pending invoices, including issued payment links. Late callbacks go to review.
  update business_private.commission_invoices set status='voided' where id=i and status='pending';
  if found then update business_private.service_charges set invoice_id=null where invoice_id=i;end if;
 end if;
 update business_private.service_charges set
  status=case when target_status='cancelled' then case when status in('paid','credit_due') then 'credit_due' else 'void' end else status end,
  needs_review=case when target_status='disputed' then true when target_status='cancelled' then status in('paid','credit_due') else false end
 where kind='lesson' and source_id=b.id;
 previous_status:=b.status;
 update business_private.bookings set status=target_status,note=note,hold_until=null where id=b.id returning * into b;
 insert into business_private.audit(actor_id,action,entity_id) values(u,a,b.id);
 insert into business_private.commission_audit(actor_id,action,source_id,details) values(u,a,b.id,jsonb_build_object('note',note,'from',previous_status,'to',target_status));
 if target_status='cancelled' and (select count(*) from business_private.bookings x where x.tutor_id=b.tutor_id and x.student_id=b.student_id and x.status='cancelled' and x.snapshot->>'commissionPolicy'='urgent-confirmation-v1' and x.created_at>now()-interval '30 days')>=3 then
  perform business_private.enqueue_business_notification(business_private.notification_admins(),'urgent-cancellations:'||b.id,'bookings','booking_review',b.id,'Повторні скасування занять','Перевірте історію домовленостей. Самі скасування не доводять порушення.',jsonb_build_object('module','tutoring','view','moderation','entityId',b.id),'monitor',false,true);
 end if;
 return to_jsonb(b);
end$$;
create or replace function public.xelay_tutoring_command(command jsonb) returns jsonb language sql security invoker set search_path='' as $$select business_private.tutoring_command(command)$$;

-- Add policy and cancellation history to already permission-filtered workspace rows.
alter function business_private.tutoring_workspace() rename to tutoring_workspace_before_urgent_commission;
revoke all on function business_private.tutoring_workspace_before_urgent_commission() from public,anon,authenticated,service_role;
create function business_private.tutoring_workspace() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb:=business_private.tutoring_workspace_before_urgent_commission(); rows jsonb; admin boolean:=public.xelay_opportunities_is_admin();
begin
 select coalesce(jsonb_agg(j||jsonb_build_object('commissionPolicy',b.snapshot->>'commissionPolicy','commissionState',
  case when sc.needs_review then 'review' else sc.status end)||case when admin then jsonb_build_object('recentPairCancellations',
   (select count(*) from business_private.bookings x where x.tutor_id=b.tutor_id and x.student_id=b.student_id and x.status='cancelled' and x.snapshot->>'commissionPolicy'='urgent-confirmation-v1' and x.created_at>now()-interval '30 days'),
   'commissionHistory',coalesce((select jsonb_agg(jsonb_build_object('action',h.action,'at',h.created_at,'note',h.details->>'note') order by h.id) from business_private.commission_audit h where h.source_id=b.id),'[]'::jsonb)) else '{}'::jsonb end),'[]'::jsonb)
 into rows from jsonb_array_elements(result->'bookings') j join business_private.bookings b on b.id=(j->>'id')::uuid
 left join business_private.service_charges sc on sc.kind='lesson' and sc.source_id=b.id;
 return jsonb_set(result,'{bookings}',rows);
end$$;
create or replace function public.xelay_tutoring_workspace() returns jsonb language sql security invoker set search_path='' as $$select business_private.tutoring_workspace()$$;
alter function business_private.notification_can_read(text,uuid,uuid) rename to notification_can_read_before_urgent_commission;
revoke all on function business_private.notification_can_read_before_urgent_commission(text,uuid,uuid) from public,anon,authenticated,service_role;
create function business_private.notification_can_read(k text,i uuid,u uuid) returns boolean language plpgsql stable security definer set search_path='' as $$begin
 if k='booking_review' and public.xelay_opportunities_is_admin() and exists(select 1 from business_private.bookings b where b.id=i and b.status='cancelled' and b.snapshot->>'commissionPolicy'='urgent-confirmation-v1') then return true;end if;
 return business_private.notification_can_read_before_urgent_commission(k,i,u);
end$$;
revoke all on function business_private.notification_can_read(text,uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function business_private.urgent_commission_matched(),business_private.tutoring_command(jsonb),business_private.tutoring_workspace(),public.xelay_tutoring_command(jsonb),public.xelay_tutoring_workspace() from public,anon,authenticated,service_role;
grant execute on function business_private.tutoring_command(jsonb),business_private.tutoring_workspace(),public.xelay_tutoring_command(jsonb),public.xelay_tutoring_workspace() to authenticated;
commit;
