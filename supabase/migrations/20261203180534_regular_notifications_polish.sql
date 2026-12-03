begin;
do $$declare d text;begin
 d:=pg_get_functiondef('business_private.notify_business_row()'::regprocedure);
 if position('if tg_table_name=''opportunities_applications'' then' in d)=0 then raise exception 'REGULAR_NOTIFICATION_PATCH_MISMATCH';end if;
 d:=replace(d,'if tg_table_name=''opportunities_applications'' then','if tg_table_name=''bookings'' and n->''snapshot''->>''commissionPolicy''=''regular-v1'' then return new;end if; if tg_table_name=''opportunities_applications'' then');execute d;
 d:=pg_get_functiondef('business_private.regular_tick()'::regprocedure);
 d:=replace(d,'(total/100.0)::text','to_char(total/100.0,''FM999999990.00'')');
 d:=replace(d,'''view'',''regular'',''entityId'',i','''view'',''regular-finance'',''entityId'',i');execute d;
end$$;
create function business_private.regular_invoice_notice() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.week_start is not null and new.status is distinct from old.status then
 perform business_private.enqueue_business_notification(array[new.owner_id],'regular-payment:'||new.id||':'||new.status,'billing','regular_invoice',new.id,
 case new.status when 'paid' then 'Комісію Xelay оплачено' when 'refunded' then 'Повернення оплати підтверджено' when 'review' then 'Платіж потребує перевірки' else 'Стан рахунку змінено' end,
 'Рахунок на '||to_char(new.amount_minor/100.0,'FM999999990.00')||' грн.',jsonb_build_object('module','tutoring','view','regular-finance','entityId',new.id),new.status,new.status='review',true,null);
 end if;return new;end$$;
create trigger regular_invoice_notice after update on business_private.commission_invoices for each row execute function business_private.regular_invoice_notice();
revoke all on function business_private.regular_invoice_notice() from public,anon,authenticated,service_role;
commit;
