-- A single durable prize; no direct browser or service-table access.
create table public.winter_telegram_prize (
  campaign_id text primary key check (campaign_id = 'winter-2026'),
  draw_at timestamptz not null,
  winner_id uuid,
  drawn_at timestamptz,
  participant_count integer,
  check ((winner_id is null) = (drawn_at is null))
);
alter table public.winter_telegram_prize enable row level security;
revoke all on public.winter_telegram_prize from public, anon, authenticated, service_role;
insert into public.winter_telegram_prize(campaign_id,draw_at)
values ('winter-2026', timestamptz '2026-12-02 16:00:00+00' + floor(random()*30)::integer * interval '1 day');

alter function public.xelay_winter_advent(uuid,uuid,integer) rename to xelay_private_winter_advent_base;
revoke all on function public.xelay_private_winter_advent_base(uuid,uuid,integer) from public,anon,authenticated,service_role;

create function public.xelay_winter_advent(p_user_id uuid,p_session_id uuid,p_claim_day integer default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  result jsonb;
  prize public.winter_telegram_prize%rowtype;
  candidates uuid[];
  selected uuid;
  current_time_value timestamptz;
begin
  -- The original function validates the service role, live session and account.
  result := public.xelay_private_winter_advent_base(p_user_id,p_session_id,p_claim_day);
  if not (result->>'eligible')::boolean then return result; end if;
  current_time_value := public.xelay_private_winter_clock();
  select * into prize from public.winter_telegram_prize where campaign_id='winter-2026';
  if prize.drawn_at is null and current_time_value >= prize.draw_at then
    select * into prize from public.winter_telegram_prize where campaign_id='winter-2026' for update;
  end if;
  if prize.drawn_at is null and current_time_value >= prize.draw_at then
    select array_agg(c.user_id order by c.user_id) into candidates from (
      select distinct a.user_id from public.winter_advent_claims a
      join auth.users u on u.id=a.user_id
      join public.profiles p on p.id=u.id
      where a.campaign_id='winter-2026' and a.claimed_at <= prize.draw_at
      and u.email_confirmed_at is not null and u.deleted_at is null
      and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until <= current_time_value)
    ) c;
    if coalesce(cardinality(candidates),0)>0 then
      selected := candidates[1+floor(random()*cardinality(candidates))::integer];
      update public.winter_telegram_prize set winner_id=selected,drawn_at=current_time_value,
        participant_count=cardinality(candidates) where campaign_id='winter-2026'
        returning * into prize;
    elsif current_time_value < timestamptz '2026-12-31 22:00:00+00' then
      -- Empty draw: postpone, never reward whoever happens to trigger the request.
      update public.winter_telegram_prize set draw_at=least(current_time_value+interval '1 day',
        timestamptz '2026-12-31 21:59:59+00') where campaign_id='winter-2026';
    end if;
  end if;
  return result || jsonb_build_object('telegramPrize',case
    when prize.winner_id=p_user_id then 'won'
    when prize.drawn_at is not null or current_time_value >= timestamptz '2026-12-31 22:00:00+00' then 'finished'
    when jsonb_array_length(result->'claimedDays')>0 then 'entered'
    else 'waiting' end);
end;
$$;
revoke all on function public.xelay_winter_advent(uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.xelay_winter_advent(uuid,uuid,integer) to service_role;
