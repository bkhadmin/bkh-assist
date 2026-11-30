-- Giving the next refill rounds, calls to patients, and the reminder setting.
-- Rules are shared code: packages/shared/src/refill.ts. Nothing here writes to HOSxP.

-- completed = everything the doctor ordered has been given.
alter table refill_plans drop constraint refill_plans_status_check;
alter table refill_plans add constraint refill_plans_status_check
  check (status in ('draft', 'verified', 'booking', 'booked', 'completed', 'cancelled'));
alter table refill_plans drop constraint refill_plans_booked_check;
alter table refill_plans add constraint refill_plans_booked_check
  check (status not in ('booking', 'booked', 'completed') or (booked_db is not null and booked_by is not null));
create index refill_plans_unfinished_idx on refill_plans (end_date) where status not in ('completed', 'cancelled');

-- What one visit gave from a plan (round 1 is the plan's own visit and has no row here).
create table refill_gives (
  id bigint generated always as identity primary key,
  plan_id bigint not null references refill_plans(id) on delete cascade,
  round_no smallint not null check (round_no >= 2),
  vn text not null,                              -- the visit the drugs were ordered in
  given_on date not null,                        -- its date
  next_due date,                                 -- when the rest of this round is picked up; null = the round is closed
  machine_id bigint references machines(id) on delete set null,
  created_by text not null,                      -- HOSxP login that had the visit open (vn_lock)
  created_at timestamptz not null default now(),
  updated_by text,                               -- saving the same visit again replaces its quantities
  updated_at timestamptz,
  unique (plan_id, vn),
  foreign key (plan_id, round_no) references refill_rounds(plan_id, round_no) on delete cascade,
  check (next_due > given_on)
);

create table refill_give_items (
  give_id bigint not null references refill_gives(id) on delete cascade,
  item_id bigint not null references refill_plan_items(id) on delete cascade,
  qty integer not null check (qty > 0),
  primary key (give_id, item_id)
);

-- Every save and removal above, never changed: refill_gives itself only holds the latest state.
create table refill_give_log (
  id bigint generated always as identity primary key,
  plan_id bigint not null references refill_plans(id) on delete cascade,
  vn text not null,
  action text not null check (action in ('give', 'ungive')),
  round_no smallint not null,
  next_due date,
  items jsonb not null,                          -- {refill_plan_items.id: quantity given, or removed by 'ungive'}
  machine_id bigint references machines(id) on delete set null,
  created_by text not null,                      -- HOSxP login that had the visit open (vn_lock)
  created_at timestamptz not null default now()
);
create index refill_give_log_plan_idx on refill_give_log (plan_id, id);

-- Calls to patients about a plan. The note must not hold phone numbers or other personal details.
create table refill_contacts (
  id bigint generated always as identity primary key,
  plan_id bigint not null references refill_plans(id) on delete cascade,
  result text not null check (result in ('reached', 'no_answer', 'other')),
  note text not null default '',
  machine_id bigint references machines(id) on delete set null,
  created_by text not null,                      -- latest HOSxP login on that PC
  created_at timestamptz not null default now()
);
create index refill_contacts_plan_idx on refill_contacts (plan_id, id desc);

-- One row of settings, edited on the admin page.
create table refill_settings (
  id boolean primary key default true check (id),
  notify_days smallint not null default 7 check (notify_days between 0 and 60),
  updated_at timestamptz not null default now()
);
insert into refill_settings default values;
