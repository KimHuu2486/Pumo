-- Purpose: Fill the local Pumi test account with twelve months of varied, repeatable sample data.
-- Usage: psql -v ON_ERROR_STOP=1 -d pumo_live_test -f sample-data.sql (after Seed created the account).
-- Running it again replaces only the rows it created; entries added by hand in the app are kept.
\set QUIET on
set client_min_messages = warning;
begin;

do $guard$
begin
  if current_database() <> 'pumo_live_test' then
    raise exception 'Chỉ tạo dữ liệu mẫu trong PostgreSQL test cục bộ.';
  end if;
  if not exists (select 1 from identity.accounts where "Email" = 'pumi-test@example.test') then
    raise exception 'Chưa có tài khoản test. Chạy Seed trước.';
  end if;
end $guard$;

-- A fixed seed keeps every run identical for the same calendar day.
select setseed(0.2026) \g /dev/null

create temp table ctx on commit drop as
select a."Id" as owner,
       (now() at time zone 'Asia/Ho_Chi_Minh')::date as today,
       (date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') - interval '11 months')::date as first_day
from identity.accounts a where a."Email" = 'pumi-test@example.test';

-- Returns a stable identifier, so a later run can find the rows of an earlier run.
create function pg_temp.sid(kind text, n text) returns uuid language sql immutable as
$$ select md5('pumi-sample-' || kind || '-' || n)::uuid $$;
-- Returns a random amount between lo and hi, rounded to step.
create function pg_temp.amount(lo int, hi int, step int) returns bigint language sql volatile as
$$ select (round((lo + random() * (hi - lo)) / step) * step)::bigint $$;
-- Picks one label at random.
create function pg_temp.pick(options text[]) returns text language sql volatile as
$$ select options[1 + floor(random() * array_length(options, 1))::int] $$;

create temp table purpose_plan (name text, color text, icon text, active boolean, budget bigint, used numeric) on commit drop;
-- "budget" applies to past months; "used" is the share of this month's budget already spent.
insert into purpose_plan values
  ('Ăn uống',   '#c2467f', 'food',     true,  4000000, 0.93),
  ('Nhà ở',     '#7a5cc7', 'home',     true,  3500000, 1.00),
  ('Hóa đơn',   '#1f8a8a', 'bank',     true,  1300000, 0.88),
  ('Đi lại',    '#d9691f', 'travel',   true,  1100000, 0.72),
  ('Cà phê',    '#8a5a3c', 'food',     true,   600000, 0.97),
  ('Giải trí',  '#2f7fd8', 'target',   true,   900000, 1.18),
  ('Mua sắm',   '#c23b3b', 'shopping', true,  1200000, 1.06),
  ('Sách vở',   '#b58a00', 'shopping', true,   400000, 0.45),
  ('Học tập',   '#4a6fa5', 'target',   true,   800000, 0.60),
  ('Sức khỏe',  '#2e8b57', 'wallet',   true,   700000, 0.65),
  ('Quà tặng',  '#d0569b', 'shopping', true,   500000, 0.50),
  ('Du lịch',   '#0f7fa8', 'travel',   true,   500000, 0.30),
  ('Thú cưng',  '#6b7280', 'wallet',   false,  300000, null);

insert into ledger.purpose_wallets ("Id", "UserId", "Name", "NormalizedName", "IsActive", "Color", "Icon")
select pg_temp.sid('purpose', name), owner, name, upper(name collate "und-x-icu"), active, color, icon
from purpose_plan, ctx
on conflict ("UserId", "NormalizedName") do update
set "Color" = excluded."Color", "Icon" = excluded."Icon", "IsActive" = excluded."IsActive";

insert into ledger.source_wallets ("Id", "UserId", "Name", "NormalizedName", "BalanceVnd", "SourceType", "Color", "Icon", "AwaitingReconciliation")
select pg_temp.sid('source', v.name), owner, v.name, upper(v.name collate "und-x-icu"), 0, v.type, v.color, v.type, false
from ctx, (values ('Tiền mặt', 'cash', '#00583B'), ('Thẻ ngân hàng', 'bank', '#1f5fa8'), ('Ví MoMo', 'ewallet', '#a5206f')) v(name, type, color)
where not exists (
  select 1 from ledger.source_wallets w
  where w."UserId" = owner and w."DeletedAt" is null and w."NormalizedName" = upper(v.name collate "und-x-icu"));

create temp table entry (
  n serial, day date, hour int, purpose text, source text, amount bigint, note text,
  expense boolean default true, transfer text, goal text) on commit drop;

do $entries$
declare
  d date; today date; mon int; dom int; dow int;
begin
  select ctx.today, first_day into today, d from ctx;
  while d <= today loop
    mon := extract(month from d); dom := extract(day from d); dow := extract(isodow from d);
    -- Everyday meals, coffee and transport.
    if random() < 0.75 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 7, 'Ăn uống', 'Tiền mặt', pg_temp.amount(20000, 40000, 5000), pg_temp.pick(array['Bánh mì', 'Xôi sáng', 'Phở', 'Bún bò', 'Bánh cuốn', null]));
    end if;
    if dow <= 5 and random() < 0.9 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 12, 'Ăn uống', pg_temp.pick(array['Tiền mặt', 'Ví MoMo']), pg_temp.amount(35000, 65000, 5000), pg_temp.pick(array['Cơm trưa', 'Cơm tấm', 'Bún chả', 'Cơm văn phòng', 'Mì quảng']));
    end if;
    if random() < 0.35 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 19, 'Ăn uống', 'Ví MoMo', pg_temp.amount(50000, 120000, 5000), pg_temp.pick(array['Ăn tối', 'Đặt đồ ăn', 'Lẩu với bạn', 'Gà rán', 'Hủ tiếu']));
    end if;
    if dow = 7 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 9, 'Ăn uống', 'Thẻ ngân hàng', pg_temp.amount(180000, 380000, 10000), 'Đi chợ, siêu thị cả tuần');
    end if;
    if random() < (case when dow >= 6 then 0.55 else 0.3 end) then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 15, 'Cà phê', pg_temp.pick(array['Tiền mặt', 'Ví MoMo']), pg_temp.amount(25000, 65000, 5000), pg_temp.pick(array['Cà phê sữa', 'Trà sữa', 'Trà đào', 'Cà phê gặp bạn']));
    end if;
    if dow = 1 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 8, 'Đi lại', 'Tiền mặt', pg_temp.amount(70000, 100000, 10000), 'Đổ xăng');
    end if;
    if random() < 0.16 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 21, 'Đi lại', 'Ví MoMo', pg_temp.amount(25000, 110000, 1000), pg_temp.pick(array['Grab về nhà', 'Xe ôm công nghệ', 'Gửi xe']));
    end if;
    -- Weekend fun.
    if dow = 6 and random() < 0.75 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 20, 'Giải trí', pg_temp.pick(array['Ví MoMo', 'Thẻ ngân hàng']), pg_temp.amount(90000, 320000, 10000), pg_temp.pick(array['Xem phim', 'Karaoke', 'Bowling', 'Board game', 'Vé hòa nhạc']));
    end if;
    -- Irregular spending.
    if random() < 0.05 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 18, 'Mua sắm', pg_temp.pick(array['Thẻ ngân hàng', 'Ví MoMo']), pg_temp.amount(120000, 550000, 10000), pg_temp.pick(array['Áo thun', 'Đồ gia dụng', 'Giày', 'Mỹ phẩm', 'Tai nghe']));
    end if;
    if random() < 0.05 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 17, 'Sách vở', 'Ví MoMo', pg_temp.amount(45000, 220000, 5000), pg_temp.pick(array['Sách kỹ năng', 'Truyện tranh', 'Vở và bút', 'Giáo trình']));
    end if;
    if random() < 0.04 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 10, 'Sức khỏe', 'Tiền mặt', pg_temp.amount(40000, 260000, 10000), pg_temp.pick(array['Thuốc cảm', 'Vitamin', 'Khám bệnh']));
    end if;
    if random() < 0.025 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 11, 'Quà tặng', 'Tiền mặt', pg_temp.amount(200000, 500000, 50000), pg_temp.pick(array['Mừng cưới', 'Quà sinh nhật']));
    end if;
    if random() < 0.03 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 16, null, pg_temp.pick(array['Tiền mặt', 'Ví MoMo']), pg_temp.amount(20000, 180000, 5000), pg_temp.pick(array['Chưa nhớ khoản gì', 'Rút lẻ', null]));
    end if;

    -- Fixed days of the month.
    if dom = 1 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 9, 'Nhà ở', 'Thẻ ngân hàng', 3500000, 'Tiền thuê nhà'),
        (d, 9, 'Giải trí', 'Thẻ ngân hàng', 108000, 'Gói xem phim');
    elsif dom = 3 then
      insert into entry(day, hour, purpose, source, amount, note) values (d, 18, 'Sức khỏe', 'Thẻ ngân hàng', 350000, 'Thẻ tập gym');
    elsif dom = 5 then
      insert into entry(day, hour, source, amount, note, expense) values (d, 8, 'Thẻ ngân hàng', case when mon >= 7 then 15500000 else 14000000 end, 'Lương tháng', false);
    elsif dom = 8 then
      insert into entry(day, hour, purpose, source, amount, note) values (d, 9, 'Hóa đơn', 'Ví MoMo', 120000, 'Cước điện thoại');
    elsif dom = 10 then
      insert into entry(day, hour, purpose, source, amount, note) values
        (d, 9, 'Hóa đơn', 'Thẻ ngân hàng', case when mon between 4 and 7 then pg_temp.amount(750000, 980000, 1000) else pg_temp.amount(380000, 560000, 1000) end, 'Tiền điện'),
        (d, 9, 'Hóa đơn', 'Thẻ ngân hàng', pg_temp.amount(90000, 140000, 1000), 'Tiền nước');
    elsif dom = 15 then
      insert into entry(day, hour, purpose, source, amount, note) values (d, 9, 'Hóa đơn', 'Thẻ ngân hàng', 220000, 'Internet');
      if d < today - 90 then
        insert into entry(day, hour, purpose, source, amount, note) values (d, 17, 'Thú cưng', 'Ví MoMo', pg_temp.amount(180000, 320000, 10000), 'Thức ăn cho mèo');
      end if;
    elsif dom = 20 and mon % 2 = 0 then
      insert into entry(day, hour, source, amount, note, expense) values (d, 14, 'Ví MoMo', pg_temp.amount(1000000, 3000000, 100000), 'Làm thêm tự do', false);
    end if;
    -- Money moved between wallets must never count as income or spending.
    if dom in (6, 20) then
      insert into entry(day, hour, source, amount, note, expense, transfer) values
        (d, 10, 'Thẻ ngân hàng', 1500000, 'Rút tiền mặt', true, 'atm-' || d), (d, 10, 'Tiền mặt', 1500000, 'Rút tiền mặt', false, 'atm-' || d),
        (d, 11, 'Thẻ ngân hàng', 1200000, 'Nạp ví MoMo', true, 'momo-' || d), (d, 11, 'Ví MoMo', 1200000, 'Nạp ví MoMo', false, 'momo-' || d);
    end if;

    -- Seasonal events make months clearly different from each other.
    case to_char(d, 'MM-DD')
      when '01-25' then insert into entry(day, hour, source, amount, note, expense) values (d, 9, 'Thẻ ngân hàng', 14000000, 'Thưởng Tết', false);
      when '02-08' then insert into entry(day, hour, purpose, source, amount, note) values
        (d, 10, 'Mua sắm', 'Thẻ ngân hàng', 2850000, 'Sắm Tết'), (d, 15, 'Ăn uống', 'Tiền mặt', 1250000, 'Bánh mứt, thực phẩm Tết');
      when '02-14' then insert into entry(day, hour, purpose, source, amount, note) values (d, 8, 'Đi lại', 'Thẻ ngân hàng', 1680000, 'Vé xe về quê khứ hồi');
      when '02-17' then insert into entry(day, hour, purpose, source, amount, note) values (d, 9, 'Quà tặng', 'Tiền mặt', 2000000, 'Lì xì');
      when '03-08' then insert into entry(day, hour, purpose, source, amount, note) values (d, 9, 'Quà tặng', 'Ví MoMo', 450000, 'Hoa và quà 8/3');
      when '03-12' then insert into entry(day, hour, purpose, source, amount, note) values (d, 9, 'Học tập', 'Thẻ ngân hàng', 4800000, 'Học phí tiếng Anh');
      when '04-29' then insert into entry(day, hour, purpose, source, amount, note) values
        (d, 8, 'Du lịch', 'Thẻ ngân hàng', 1450000, 'Phòng khách sạn Vũng Tàu'), (d, 19, 'Du lịch', 'Tiền mặt', 620000, 'Hải sản Vũng Tàu');
      when '05-18' then insert into entry(day, hour, purpose, source, amount, note) values (d, 9, 'Đi lại', 'Thẻ ngân hàng', 780000, 'Bảo dưỡng xe, thay lốp');
      when '06-11' then insert into entry(day, hour, purpose, source, amount, note) values (d, 9, 'Sức khỏe', 'Thẻ ngân hàng', 2400000, 'Trám răng, lấy cao răng');
      when '07-16' then insert into entry(day, hour, source, amount, note, goal) values (d, 9, 'Thẻ ngân hàng', 3200000, 'Vé máy bay và khách sạn Đà Lạt', 'Chuyến đi Đà Lạt');
      when '07-18' then insert into entry(day, hour, purpose, source, amount, note) values
        (d, 10, 'Du lịch', 'Tiền mặt', 540000, 'Thuê xe máy Đà Lạt'), (d, 19, 'Du lịch', 'Ví MoMo', 730000, 'Ăn uống Đà Lạt'), (d, 21, 'Du lịch', 'Tiền mặt', 310000, 'Đặc sản làm quà');
      when '09-10' then insert into entry(day, hour, purpose, source, amount, note) values
        (d, 9, 'Học tập', 'Thẻ ngân hàng', 5200000, 'Học phí khóa phân tích dữ liệu'), (d, 11, 'Sách vở', 'Ví MoMo', 640000, 'Giáo trình học kỳ mới');
      when '10-20' then insert into entry(day, hour, purpose, source, amount, note) values (d, 9, 'Quà tặng', 'Ví MoMo', 520000, 'Quà 20/10');
      when '11-11' then insert into entry(day, hour, purpose, source, amount, note) values
        (d, 0, 'Mua sắm', 'Ví MoMo', 890000, 'Săn sale 11/11'), (d, 12, 'Mua sắm', 'Thẻ ngân hàng', 1750000, 'Máy hút bụi giảm giá');
      when '11-20' then insert into entry(day, hour, purpose, source, amount, note) values (d, 9, 'Quà tặng', 'Tiền mặt', 300000, 'Quà thầy cô 20/11');
      when '12-12' then insert into entry(day, hour, purpose, source, amount, note) values
        (d, 0, 'Mua sắm', 'Ví MoMo', 760000, 'Săn sale 12/12'), (d, 9, 'Học tập', 'Thẻ ngân hàng', 450000, 'Lệ phí thi chứng chỉ');
      when '12-19' then insert into entry(day, hour, purpose, source, amount, note) values (d, 9, 'Du lịch', 'Thẻ ngân hàng', 350000, 'Đặt cọc homestay cuối tuần');
      when '12-24' then insert into entry(day, hour, purpose, source, amount, note) values
        (d, 19, 'Giải trí', 'Thẻ ngân hàng', 480000, 'Tiệc Giáng sinh'), (d, 12, 'Quà tặng', 'Ví MoMo', 320000, 'Quà Giáng sinh');
      else null;
    end case;
    d := d + 1;
  end loop;
end $entries$;

-- Entries later than the current hour would sit in the future.
update entry set hour = 0 from ctx where day = ctx.today;

-- Goals: three open ones at different stages and one completed trip.
create temp table goal_plan (name text, target bigint, saved bigint, spent bigint, status text, color text, icon text) on commit drop;
insert into goal_plan values
  ('Mua laptop mới',    22000000, 13500000, 0, 'active', '#2f7fd8', 'shopping'),
  ('Quỹ khẩn cấp',      30000000,  9000000, 0, 'active', '#2e8b57', 'bank'),
  ('Du lịch Nhật Bản',  40000000,  2500000, 0, 'active', '#0f7fa8', 'travel'),
  ('Chuyến đi Đà Lạt',   3500000,        0, 0, 'completed', '#7a5cc7', 'travel');
update goal_plan g set spent = coalesce((select sum(amount) from entry e where e.goal = g.name), 0);

delete from ledger.transactions t using ctx
where t."UserId" = owner and t."Id" in (select pg_temp.sid('entry', i::text) from generate_series(1, 20000) i);
delete from planning.goals g using ctx, goal_plan p where g."UserId" = owner and g."Id" = pg_temp.sid('goal', p.name);
delete from recurring.schedules s using ctx
where s."UserId" = owner and s."Id" in (select pg_temp.sid('schedule', i::text) from generate_series(1, 20) i);

insert into planning.goals ("Id", "UserId", "Name", "TargetVnd", "SavedVnd", "SpentVnd", "Status", "Color", "Icon")
select pg_temp.sid('goal', name), owner, name, target, saved, spent, status, color, icon from goal_plan, ctx;
-- Savings arrive in five equal monthly deposits.
insert into planning.goal_movements ("Id", "GoalId", "RequestId", "AmountVnd", "CreatedAt")
select pg_temp.sid('saving', name || i), pg_temp.sid('goal', name), pg_temp.sid('saving-request', name || i), saved / 5,
       ((date_trunc('month', today) - make_interval(months => 5 - i))::date + time '20:00') at time zone 'Asia/Ho_Chi_Minh'
from goal_plan, ctx, generate_series(1, 5) i where saved > 0;

insert into ledger.transactions ("Id", "UserId", "SourceWalletId", "PurposeWalletId", "AmountVnd", "IsExpense", "OccurredAt",
  "CreatedAt", "Note", "RequestId", "TransferId", "IsClassified", "GoalId", "IsDeleted")
select pg_temp.sid('entry', e.n::text), owner, s."Id", p."Id", e.amount, e.expense, at.time, at.time, e.note,
       pg_temp.sid('entry-request', e.n::text), case when e.transfer is not null then pg_temp.sid('transfer', e.transfer) end,
       true, case when e.goal is not null then pg_temp.sid('goal', e.goal) end, false
from entry e
cross join ctx
cross join lateral (select (e.day + make_time(e.hour, (e.n * 7) % 60 * (e.day < today)::int, 0)) at time zone 'Asia/Ho_Chi_Minh' as time) at
join ledger.source_wallets s on s."UserId" = owner and s."DeletedAt" is null and s."NormalizedName" = upper(e.source collate "und-x-icu")
left join ledger.purpose_wallets p on p."UserId" = owner and p."NormalizedName" = upper(e.purpose collate "und-x-icu");

insert into planning.goal_expenses ("TransactionId", "GoalId", "FromSavedVnd", "TopupVnd")
select "Id", "GoalId", 0, "AmountVnd" from ledger.transactions, ctx
where "UserId" = owner and "GoalId" in (select pg_temp.sid('goal', name) from goal_plan);

-- The opening balance keeps every wallet at or above 500.000 ₫ on every day.
with running as (
  select "SourceWalletId" as id, sum(case when "IsExpense" then -"AmountVnd" else "AmountVnd" end)
           over (partition by "SourceWalletId" order by "OccurredAt", "IsExpense", "Id") as total
  from ledger.transactions, ctx where "UserId" = owner and not "IsDeleted"
), ending as (
  select "SourceWalletId" as id, sum(case when "IsExpense" then -"AmountVnd" else "AmountVnd" end) as total
  from ledger.transactions, ctx where "UserId" = owner and not "IsDeleted" group by 1
)
update ledger.source_wallets w
set "BalanceVnd" = 500000 + greatest(0, -(select min(total) from running r where r.id = w."Id")) + ending.total
from ending, ctx
where ending.id = w."Id" and w."UserId" = owner and w."Provider" is null;

-- One monthly budget period per month, with allocations.
insert into planning.budget_periods ("Id", "UserId", "StartOn", "EndOnExclusive")
select pg_temp.sid('period', m::date::text), owner, m::date, (m + interval '1 month')::date
from ctx, generate_series(first_day::timestamp, date_trunc('month', today::timestamp), interval '1 month') m
where not exists (select 1 from planning.budget_periods b
  where b."UserId" = owner and b."StartOn" < (m + interval '1 month')::date and m::date < b."EndOnExclusive");

delete from planning.allocation_entries a using planning.budget_periods b, ctx, purpose_plan p
where a."PeriodId" = b."Id" and b."UserId" = owner
  and a."RequestId" = pg_temp.sid('allocation', b."StartOn" || p.name);

insert into planning.allocation_entries ("Id", "PeriodId", "RequestId", "PurposeId", "AmountVnd", "CreatedAt")
select pg_temp.sid('allocation-id', b."StartOn" || p.name), b."Id", pg_temp.sid('allocation', b."StartOn" || p.name), w."Id", budget.amount,
       (b."StartOn" + time '07:00') at time zone 'Asia/Ho_Chi_Minh'
from ctx
join planning.budget_periods b on b."UserId" = owner
cross join purpose_plan p
join ledger.purpose_wallets w on w."UserId" = owner and w."NormalizedName" = upper(p.name collate "und-x-icu")
cross join lateral (
  select coalesce(sum(t."AmountVnd"), 0) as spent from ledger.transactions t
  where t."UserId" = owner and t."PurposeWalletId" = w."Id" and t."IsExpense" and t."TransferId" is null and not t."IsDeleted"
    and t."OccurredAt" >= b."StartOn"::timestamp at time zone 'Asia/Ho_Chi_Minh'
    and t."OccurredAt" < b."EndOnExclusive"::timestamp at time zone 'Asia/Ho_Chi_Minh') month
cross join lateral (
  -- This month is sized from real spending, so near-limit, exceeded and roomy budgets always exist.
  select case when b."StartOn" <= today and today < b."EndOnExclusive" and p.used is not null and month.spent > 0
              then greatest(50000, round(month.spent / p.used / 10000) * 10000)::bigint
              else p.budget end as amount) budget
where (p.active or month.spent > 0) and b."StartOn" >= first_day;

-- Schedules start on their next due date, so nothing is generated for days already recorded above.
insert into recurring.schedules ("Id", "UserId", "Name", "ExpectedAmountVnd", "IsExpense", "Frequency", "Interval",
  "ExpectedSourceId", "FirstDueOn", "NextDueOn", "SuggestedPurposeId", "Status")
select pg_temp.sid('schedule', v.n::text), owner, v.name, v.amount, v.expense, v.frequency, 1, s."Id", due.day, due.day, p."Id", v.status
from ctx
cross join (values
  (1, 'Tiền thuê nhà', 3500000, true, 'monthly', 1, 'Nhà ở', 'Thẻ ngân hàng', 'active'),
  (2, 'Lương tháng', 15500000, false, 'monthly', 5, null, 'Thẻ ngân hàng', 'active'),
  (3, 'Thẻ tập gym', 350000, true, 'monthly', 3, 'Sức khỏe', 'Thẻ ngân hàng', 'active'),
  (4, 'Internet', 220000, true, 'monthly', 15, 'Hóa đơn', 'Thẻ ngân hàng', 'active'),
  (5, 'Cước điện thoại', 120000, true, 'monthly', 8, 'Hóa đơn', 'Ví MoMo', 'active'),
  (6, 'Gói nghe nhạc', 59000, true, 'monthly', 12, 'Giải trí', 'Ví MoMo', 'paused')
) v(n, name, amount, expense, frequency, dom, purpose, source, status)
cross join lateral (
  select (date_trunc('month', today) + make_interval(months => (v.dom <= extract(day from today))::int, days => v.dom - 1))::date as day) due
join ledger.source_wallets s on s."UserId" = owner and s."DeletedAt" is null and s."NormalizedName" = upper(v.source collate "und-x-icu")
left join ledger.purpose_wallets p on p."UserId" = owner and p."NormalizedName" = upper(v.purpose collate "und-x-icu");

commit;

\echo Dữ liệu mẫu theo tháng:
select to_char("OccurredAt" at time zone 'Asia/Ho_Chi_Minh', 'YYYY-MM') as thang, count(*) as so_dong,
       sum("AmountVnd") filter (where not "IsExpense" and "TransferId" is null) as thu,
       sum("AmountVnd") filter (where "IsExpense" and "TransferId" is null) as chi
from ledger.transactions t join identity.accounts a on a."Id" = t."UserId"
where a."Email" = 'pumi-test@example.test' and not t."IsDeleted" group by 1 order by 1;
